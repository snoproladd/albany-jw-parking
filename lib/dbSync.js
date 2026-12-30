/**
 * ============================================================
 *  dbSync.js
 *  Centralized database access layer for volunteer management.
 *  - Draft-based registration lifecycle
 *  - Registered-user My Account updates
 * ============================================================
 */

// ============================================================
// Imports
// ============================================================
import {
    query as rawQuery,
    whoAmI,
    healthProbe,
} from "../src/config/azureConfig.js";
import { hashPassword, makeUnusablePassword } from "./passwordVer.js";
import sql from "mssql";
import { WHATS_NEW } from "../src/config/whatsNew.js";
import { isProfileComplete } from "./volunteerStatus.js";
import { withScope, getRequestContext } from "./sql.js";
import { neighbourGroups } from "./scheduleNeighbours.js";
import {
    BACK_TO_BACK_DEFAULT_GAP,
    LONG_STRETCH_DEFAULT_HOURS,
    isValidGapMinutes,
    isValidLongStretchHours,
} from "../public/js/shiftChains.js";



// ============================================================
// Logging Helpers
// ============================================================
/**
 * @param {...any} args
 */
function log(...args) {
    console.log(`[${new Date().toISOString()}] [lib/dbSync.js]`, ...args);
}
/**
 * @param {...any} args
 */
function logError(...args) {
    console.error(`[${new Date().toISOString()}] [lib/dbSync.js]`, ...args);
}

// ============================================================
// Exec Wrapper
// ============================================================

/**
 * Wrapper for rawQuery() from azureConfig.js
 * @param {string} sqlText
 * @param {(req: import("mssql").Request) => void} [bindParamsFn]
 * @returns {Promise<import("mssql").IResult<any>>}
 */
export async function exec(sqlText, bindParamsFn) {
    log("exec called");
    return rawQuery(sqlText, bindParamsFn);
}

// ============================================================
// Volunteer Cache
// ============================================================

/**
 * Load all volunteers into in-memory caches keyed by registration_id and id.
 * @returns {Promise<{byRegistrationId: Record<string, any>, byUserId: Record<number, any>}>}
 */
export async function loadVolunteerCache() {
    const tsql = `SELECT * FROM dbo.volunteer_in;`;
    const result = await exec(tsql);
    const rows = result.recordset || [];

    /** @type {Record<string, any>} */
    const byRegistrationId = {};
    /** @type {Record<number, any>} */
    const byUserId = {};

    for (const row of rows) {
        if (row.registration_id) byRegistrationId[row.registration_id] = row;
        if (row.id) byUserId[row.id] = row;
    }

    return { byRegistrationId, byUserId };
}

/** How many days a set-password link works after it was last sent (3.23.0). */
export const RESET_LINK_DAYS = 7;

/**
 * Mark a volunteer as having a pending password reset or resume link.
 *
 * - Stores the provided hash into pending_pass_hash.
 * - Sets pending_pass_reset = 1.
 * - Stamps the appropriate per-channel cooldown column based on type + method.
 *
 * @param {number} id
 * @param {string} hash
 * @param {"resume"|"reset"} [linkType="reset"]
 * @param {"email"|"sms"} [channel="email"]
 * @returns {Promise<void>}
 */
export async function setPendingReset(
    id,
    hash,
    linkType = "reset",
    channel = "email",
) {
    const channelCol =
        linkType === "resume"
            ? channel === "sms"
                ? "last_resume_sms_sent_at"
                : "last_resume_email_sent_at"
            : channel === "sms"
                ? "last_reset_sms_sent_at"
                : "last_reset_email_sent_at";

    const tsql = `
        UPDATE dbo.volunteer_in
        SET pending_pass_reset      = 1,
            pending_pass_hash       = @hash,
            last_pass_reset_sent_at = SYSUTCDATETIME(),
            ${channelCol}           = SYSUTCDATETIME(),
            last_updated            = SYSUTCDATETIME()
        WHERE id = @id;
    `;

    await exec(tsql, (req) => {
        req.input("id", sql.Int, id);
        req.input("hash", sql.NVarChar(200), hash);
    });
}

/**
 * Clear a pending password reset for a volunteer.
 *
 * - Sets pending_pass_reset = 0
 * - Clears pending_pass_hash to NULL
 * - Updates last_updated
 *
 * @param {number} id
 * @returns {Promise<void>}
 */
export async function clearPendingReset(id) {
    const tsql = `
    UPDATE dbo.volunteer_in
    SET pending_pass_reset = 0,
        pending_pass_hash  = NULL,
        last_updated       = SYSUTCDATETIME()
    WHERE id = @id;
  `;

    await exec(tsql, (req) => {
        req.input("id", sql.Int, id);
    });
}
// ============================================================
// CONTINUE REGISTRATION Logic (name/phone confirmation, security attempts, etc.)
// This section includes all DB interactions related to the continue-registration flow,
// which allows users to continue filling out their registration without creating an account.
// This flow includes:
// 1) Fetching the volunteer row by ID for continue-registration.
// 2) Updating security attempt counts after failed checks.
// 3) Marking an account as compromised after too many failed attempts.
// 4) Finalizing continue-registration after successful checks (optionally updating name/phone).
// ============================================================
// In lib/dbSync.js

/**
 * Fetch volunteer row used by continue-registration logic.
 *
 * Returns:
 *  {
 *    id,
 *    firstName,
 *    lastName,
 *    suffix,
 *    phone,
 *    account_status,
 *    security_attempt_count,
 *    last_step
 *  } or null
 *
 * @param {number} id
 * @returns {Promise<any|null>}
 */
export async function getVolunteerForContinueRegistration(id) {
    const result = await exec(
        `
    SELECT TOP (1)
      id,
      firstName,
      lastName,
      suffix,
      phone,
      account_status,
      security_attempt_count,
      registration_status,
      registration_id,
      last_step
    FROM dbo.volunteer_in
    WHERE id = @id;
    `,
        (reqSql) => {
            reqSql.input("id", sql.Int, id);
        },
    );

    return result.recordset?.[0] || null;
}

/**
 * Get a single volunteer row by primary key ID.
 *
 * Used by /my-account and other account-related flows.
 *
 * @param {number} id
 * @returns {Promise<any|null>} - volunteer row or null
 */
export async function getVolunteerById(id) {
    const result = await exec(
        `
    -- Per-department fields live on the current department's membership
    -- and intake note (phase 2b-3a/3b/3c).
    SELECT TOP (1) v.*,
           m.active_current_year, m.decently_import, m.decently_imported_time,
           m.decently_exported, m.decently_exported_time,
           m.disapproved_year, m.disapproved_by, m.disapproved_at,
           n.note AS notes, ISNULL(n.note_dismissed, 0) AS note_dismissed,
           n.note_dismissed_at, n.note_dismissed_by
    FROM dbo.volunteer_in v
    LEFT JOIN dbo.department_members m
      ON m.volunteer_id = v.id AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
    LEFT JOIN dbo.volunteer_notes n
      ON n.volunteer_id = v.id AND n.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
    WHERE v.id = @id;
    `,
        (reqSql) => {
            reqSql.input("id", sql.Int, id);
        },
    );

    return result.recordset?.[0] || null;
}

/**
 * The signed-in person's own volunteer row (getVolunteerById()), readable in
 * any department they are working in.
 *
 * Row-level security hides a volunteer from departments they aren't a member
 * of. A convention admin working in such a department (say Volunteer Services
 * without being a member) would otherwise get null for their own record, and
 * pages that treat a missing record as "account gone" signed them out. This
 * reads in the all_volunteers scope, which fn_rls_member allows; the
 * department-specific fields still come from the current department.
 *
 * Only pass the signed-in person's own id (req.session.userId).
 *
 * @param {number} volunteerId
 * @returns {Promise<any|null>} volunteer row or null
 */
export async function getOwnVolunteerRecord(volunteerId) {
    return withScope('all_volunteers', () => getVolunteerById(volunteerId));
}

/**
 * Fetch volunteers for the oversight selector list.
 *
 * @param {{
 *   includeInactive?: boolean,
 *   includeDeleted?:  boolean,
 * }} [opts]
 * @returns {Promise<Array<{
 *   id: number,
 *   firstName: string|null,
 *   lastName: string|null,
 *   suffix: string|null,
 *   active: boolean,
 *   registration_status: string,
 *   deleted_at: Date|null,
 *   detailsCheckedYear: number|null,
 *   gender: string|null,
 * }>>}
 */
export async function getActiveVolunteers({ includeInactive = true, includeDeleted = false } = {}) {
    const conditions = ["v.registration_status <> 'archived'"];
    if (!includeDeleted) conditions.push("v.registration_status <> 'deleted'");

    const whereClause = 'WHERE ' + conditions.join(' AND ');

    const result = await exec(
        `SELECT v.id, v.firstName, v.lastName, v.suffix, v.registration_status,
            m.active_current_year, v.deleted_at, v.gender, v.details_checked_year
     FROM dbo.volunteer_in v
     JOIN dbo.department_members m
       ON m.volunteer_id = v.id AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
     ${whereClause}
     ORDER BY v.lastName, v.firstName, v.suffix;`,
    );

    return result.recordset.map((r) => ({
        id: r.id,
        lastName: r.lastName,
        firstName: r.firstName,
        suffix: r.suffix,
        active: !!r.active_current_year,
        registration_status: r.registration_status,
        deleted_at: r.deleted_at || null,
        detailsCheckedYear: r.details_checked_year ?? null,
        gender: r.gender || null,
    }));
}

/**
 * Update audit fields (last_updated, edited_by) for a volunteer.
 *
 * Used by /my-account/finalize and can be reused elsewhere if needed.
 *
 * @param {number} id
 * @param {string} editedBy
 * @returns {Promise<void>}
 */
export async function updateVolunteerAudit(id, editedBy) {
    await exec(
        `
    UPDATE dbo.volunteer_in
    SET last_updated = SYSUTCDATETIME(),
        edited_by    = @editedBy
    WHERE id = @id;
    `,
        (reqSql) => {
            reqSql.input("id", sql.Int, id);
            reqSql.input("editedBy", sql.NVarChar(50), editedBy || null);
        },
    );
}
/**
 * Find a volunteer by phone or email (non-archived only).
 *
 * - Normalizes phone by stripping non-digits.
 * - Normalizes email to lowercase.
 * - Tries phone match if phoneDigits present.
 * - Otherwise email match.
 *
 * Returns: the first matching volunteer row or null.
 *
 * @param {string | null} phoneRaw
 * @param {string | null} emailRaw
 * @returns {Promise<any | null>}
 */
export async function findVolunteerByPhoneOrEmail(phoneRaw, emailRaw) {
    const digitsOnly = (s) => (s || "").replace(/\D+/g, "").trim();

    const phoneDigits = digitsOnly(phoneRaw);
    const normalizedPhoneDigits =
        phoneDigits && phoneDigits.length > 0 ? phoneDigits : null;

    const email = (emailRaw || "").trim().toLowerCase();
    const normalizedEmail = email || null;

    const tsql = `
    -- Per-department fields live on the current department's membership
    -- and intake note (phase 2b-3a/3b/3c).
    -- Inbound SMS runs in system scope (department 1 by fallback); routing
    -- by department arrives with phase 2c.
    SELECT TOP (1) v.*,
           m.active_current_year, m.decently_import, m.decently_imported_time,
           m.decently_exported, m.decently_exported_time,
           m.disapproved_year, m.disapproved_by, m.disapproved_at,
           n.note AS notes, ISNULL(n.note_dismissed, 0) AS note_dismissed,
           n.note_dismissed_at, n.note_dismissed_by
    FROM dbo.volunteer_in v
    LEFT JOIN dbo.department_members m
      ON m.volunteer_id = v.id AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
    LEFT JOIN dbo.volunteer_notes n
      ON n.volunteer_id = v.id AND n.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
    WHERE v.registration_status <> 'archived'
      AND (
        (@phoneDigits IS NOT NULL AND
         REPLACE(REPLACE(REPLACE(REPLACE(v.phone, '(', ''), ')', ''), '-', ''), ' ', '') = @phoneDigits
        )
        OR (@email IS NOT NULL AND LOWER(v.email) = @email)
      );
  `;

    const result = await exec(tsql, (req) => {
        req.input("phoneDigits", sql.NVarChar(50), normalizedPhoneDigits);
        req.input("email", sql.NVarChar(255), normalizedEmail);
    });

    return result.recordset?.[0] || null;
}

/**
 * Find a volunteer by ID, excluding archived registrations.
 *
 * @param {number | string} id
 * @returns {Promise<any | null>}
 */
export async function findVolunteerByIdNonArchived(id) {
    const tsql = `
    -- Per-department fields live on the current department's membership
    -- and intake note (phase 2b-3a/3b/3c).
    SELECT TOP (1) v.*,
           m.active_current_year, m.decently_import, m.decently_imported_time,
           m.decently_exported, m.decently_exported_time,
           m.disapproved_year, m.disapproved_by, m.disapproved_at,
           n.note AS notes, ISNULL(n.note_dismissed, 0) AS note_dismissed,
           n.note_dismissed_at, n.note_dismissed_by
    FROM dbo.volunteer_in v
    LEFT JOIN dbo.department_members m
      ON m.volunteer_id = v.id AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
    LEFT JOIN dbo.volunteer_notes n
      ON n.volunteer_id = v.id AND n.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
    WHERE v.id = @id
      AND v.registration_status <> 'archived';
  `;

    const result = await exec(tsql, (req) => {
        req.input("id", sql.Int, Number(id));
    });

    return result.recordset?.[0] || null;
}

/**
 * Find volunteer by reset hash value (for password reset).
 *
 * - Compares pending_pass_hash as NVARCHAR.
 * - Only matches rows where pending_pass_reset = 1 and not archived.
 * - A link works for RESET_LINK_DAYS days after it was last sent (3.23.0).
 *
 * @param {string} hash
 * @returns {Promise<any | null>}
 */
export async function findVolunteerByResetHash(hash) {
    const tsql = `
    -- Per-department fields live on the current department's membership
    -- and intake note (phase 2b-3a/3b/3c).
    SELECT TOP (1) v.*,
           m.active_current_year, m.decently_import, m.decently_imported_time,
           m.decently_exported, m.decently_exported_time,
           m.disapproved_year, m.disapproved_by, m.disapproved_at,
           n.note AS notes, ISNULL(n.note_dismissed, 0) AS note_dismissed,
           n.note_dismissed_at, n.note_dismissed_by
    FROM dbo.volunteer_in v
    LEFT JOIN dbo.department_members m
      ON m.volunteer_id = v.id AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
    LEFT JOIN dbo.volunteer_notes n
      ON n.volunteer_id = v.id AND n.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
    WHERE v.pending_pass_reset = 1
      AND CONVERT(nvarchar(200), v.pending_pass_hash) = @hash
      AND v.last_pass_reset_sent_at >= DATEADD(DAY, -@days, SYSUTCDATETIME())
      AND v.registration_status <> 'archived';
  `;

    const result = await exec(tsql, (req) => {
        req.input("hash", sql.NVarChar(200), hash);
        req.input("days", sql.Int, RESET_LINK_DAYS);
    });

    return result.recordset?.[0] || null;
}

/**
 * The person's set-password link hash while it still works (3.23.0), so a
 * link already sent can be sent again instead of being replaced.
 *
 * @param {number} id
 * @returns {Promise<string|null>}
 */
export async function getPendingResetHash(id) {
    const result = await exec(
        `
    SELECT CONVERT(nvarchar(200), pending_pass_hash) AS hash
    FROM dbo.volunteer_in
    WHERE id = @id
      AND pending_pass_reset = 1
      AND pending_pass_hash IS NOT NULL
      AND last_pass_reset_sent_at >= DATEADD(DAY, -@days, SYSUTCDATETIME())
      AND registration_status <> 'archived';
    `,
        (req) => {
            req.input("id", sql.Int, id);
            req.input("days", sql.Int, RESET_LINK_DAYS);
        },
    );
    return result.recordset?.[0]?.hash || null;
}

/**
 * Get a volunteer row by email for account-related flows
 * (continue-without-account, upgrade-to-account, etc.).
 *
 * - Matches LOWER(email) = @email
 * - Excludes archived registrations
 * - Returns the first matching row or null
 *
 * Fields returned:
 *  {
 *    id,
 *    email,
 *    firstName,
 *    accountType,
 *    registration_status,
 *    last_step,
 *    account_status,
 *    passwordHash
 *  }
 *
 * @param {string} email
 * @returns {Promise<any|null>}
 */
export async function getVolunteerByEmailNonArchived(email) {
    const trimmedEmail = (email || "").trim().toLowerCase();
    if (!trimmedEmail) return null;

    const result = await exec(
        `
    SELECT TOP (1)
      id,
      email,
      firstName,
      accountType,
      registration_status,
      last_step,
      account_status,
      passwordHash
    FROM dbo.volunteer_in
    WHERE LOWER(email) = @email
      AND registration_status <> 'archived';
    `,
        (reqSql) => {
            reqSql.input("email", sql.NVarChar(255), trimmedEmail);
        },
    );

    return result.recordset?.[0] || null;
}

/**
 * Update the security_attempt_count for a volunteer.
 *
 * @param {number} id
 * @param {number} attempts
 * @returns {Promise<void>}
 */
export async function updateSecurityAttemptCount(id, attempts) {
    await exec(
        `
    UPDATE dbo.volunteer_in
    SET security_attempt_count = @attempts
    WHERE id = @id;
    `,
        (reqSql) => {
            reqSql.input("attempts", sql.Int, attempts);
            reqSql.input("id", sql.Int, id);
        },
    );
}

/**
 * Mark a volunteer account as compromised and redact PII.
 *
 * This preserves your existing behavior:
 *  - account_status = 'compromised'
 *  - wraps non-null firstName/lastName/suffix/email/phone in '**'
 *  - sets security_attempt_count = 3
 *
 * @param {number} id
 * @returns {Promise<void>}
 */
export async function markVolunteerCompromised(id) {
    await exec(
        `
    UPDATE dbo.volunteer_in
    SET
      account_status = 'compromised',
      firstName = CASE WHEN firstName IS NOT NULL THEN '**' + firstName + '**' ELSE NULL END,
      lastName  = CASE WHEN lastName  IS NOT NULL THEN '**' + lastName  + '**' ELSE NULL END,
      suffix    = CASE WHEN suffix    IS NOT NULL THEN '**' + suffix    + '**' ELSE NULL END,
      email     = CASE WHEN email     IS NOT NULL THEN '**' + email     + '**' ELSE NULL END,
      phone     = CASE WHEN phone     IS NOT NULL THEN '**' + phone     + '**' ELSE NULL END,
      security_attempt_count = 3
    WHERE id = @id;
    `,
        (reqSql) => {
            reqSql.input("id", sql.Int, id);
        },
    );
}

/**
 * Finalize continue-registration after successful name/phone checks.
 *
 * Behavior matches existing route:
 *  - If requireName = true: overwrite firstName/lastName/suffix with provided values.
 *  - If requireName = false: leave name fields as-is in DB.
 *  - If requirePhoneConfirm = true: overwrite phone with normalizedPhone.
 *  - If requirePhoneConfirm = false: leave phone as-is in DB.
 *  - Always set last_step to nextStep (e.g., 'personalInfo', 'congregationInfo', etc.).
 *  - Reset security_attempt_count to 0.
 *
 * @param {{
 *   id: number;
 *   requireName: boolean;
 *   requirePhoneConfirm: boolean;
 *   firstName?: string | null;
 *   lastName?: string | null;
 *   suffix?: string | null;
 *   normalizedPhone: string;
 *   nextStep: string; // e.g., "personalInfo" (no leading '/')
 * }} opts
 * @returns {Promise<void>}
 */
export async function finalizeContinueRegistration(opts) {
    const {
        id,
        requireName,
        requirePhoneConfirm,
        firstName,
        lastName,
        suffix,
        normalizedPhone,
        nextStep,
    } = opts;

    await exec(
        `
    UPDATE dbo.volunteer_in
    SET
      firstName = CASE WHEN @requireName = 1 THEN @fn ELSE firstName END,
      lastName  = CASE WHEN @requireName = 1 THEN @ln ELSE lastName END,
      suffix    = CASE WHEN @requireName = 1 THEN @sx ELSE suffix END,
      phone     = CASE WHEN @requirePhoneConfirm = 1 THEN @ph ELSE phone END,
      last_step = @nextStep,
      security_attempt_count = 0
    WHERE id = @id;
    `,
        (reqSql) => {
            reqSql.input("id", sql.Int, id);
            reqSql.input("requireName", sql.Bit, requireName ? 1 : 0);
            reqSql.input("requirePhoneConfirm", sql.Bit, requirePhoneConfirm ? 1 : 0);
            reqSql.input("fn", sql.NVarChar(100), firstName || null);
            reqSql.input("ln", sql.NVarChar(100), lastName || null);
            reqSql.input("sx", sql.NVarChar(20), suffix || null);
            reqSql.input("ph", sql.NVarChar(100), normalizedPhone || null);
            // nextStep stored without leading slash, e.g., "personalInfo"
            reqSql.input("nextStep", sql.VarChar(50), nextStep);
        },
    );
}

// ============================================================
// Get spiritual info (for summary, etc.)
// ============================================================

/**
 * Get spiritual info for a volunteer draft by registrationId.
 * @param {string} registrationId
 * @returns {Promise<any|null>}
 */
export async function getSpiritualInfo(registrationId) {
    const tsql = `
    SELECT
      auxPioneer,
      regPioneer,
      specPioneer,
      minServ,
      elder,
      sfs,
      gender      
    FROM dbo.volunteer_in
    WHERE registration_id = @registrationId;
  `;

    const result = await exec(tsql, (req) => {
        req.input("registrationId", sql.UniqueIdentifier, registrationId);
    });

    return result.recordset?.[0] ?? null;
}

// ============================================================
// Draft Inserts
// ============================================================

// lib/dbSync.js

/**
 * Insert a new draft registered volunteer with email + password.
 *
 * With ownDraftId (3.23.0) the password goes on that draft instead, keeping
 * what was already saved beyond step 1. Pass it only for the draft this same
 * browser session is filling in: anyone else must use a set-password link
 * sent to the draft's own email address.
 *
 * Returns { id, registration_id }, or null on failure.
 *
 * @param {string} email
 * @param {string} rawPassword
 * @param {number|null} [ownDraftId=null]
 * @returns {Promise<{id:number, registration_id:string} | null>}
 */
export async function insertDraftEmailPass(email, rawPassword, ownDraftId = null) {
    const trimmedEmail = (email || "").trim().toLowerCase();
    if (!trimmedEmail || !rawPassword) return null;

    const pwd = hashPassword(rawPassword);

    // Upsert pattern:
    //   1. Try to UPDATE this session's own draft (ownDraftId).
    //   2. If there is none (@@ROWCOUNT = 0), INSERT a new row.
    // Both branches write their result into @result so the caller
    // always gets back { id, registration_id }.
    const result = await exec(
        `
    DECLARE @result TABLE (id INT, registration_id UNIQUEIDENTIFIER);

    UPDATE dbo.volunteer_in
    SET
      passwordHash = @hash,
      passwordSalt = @salt,
      passwordIter = @iter,
      passwordAlgo = @algo,
      accountType  = 'registered',
      last_step    = 'emailPass'
    OUTPUT inserted.id, inserted.registration_id INTO @result
    WHERE id = @ownDraftId
      AND email = @email
      AND registration_status = 'draft';

    IF @@ROWCOUNT = 0
    BEGIN
      INSERT INTO dbo.volunteer_in (
        email,
        passwordHash,
        passwordSalt,
        passwordIter,
        passwordAlgo,
        accountType,
        registration_status,
        last_step
      )
      OUTPUT inserted.id, inserted.registration_id INTO @result
      VALUES (
        @email,
        @hash,
        @salt,
        @iter,
        @algo,
        'registered',
        'draft',
        'emailPass'
      );
    END

    -- 3.15.0: from recruits.first_year a new person joins a department only
    -- when it confirms their request (Recruits); until then they are in the
    -- unassigned pool.
    DECLARE @firstYear INT = TRY_CAST((SELECT setting_value FROM dbo.convention_settings
                                       WHERE setting_key = N'recruits.first_year') AS INT);
    DECLARE @activeYear INT = (SELECT year FROM dbo.convention_years WHERE status = 'active');
    -- Department membership for the current department (Parking until a
    -- second department exists). Skipped when the draft already has one.
    INSERT INTO dbo.department_members (volunteer_id, department_id, active_current_year)
    SELECT v.id, CAST(SESSION_CONTEXT(N'department_id') AS INT), 0
    FROM @result r
    JOIN dbo.volunteer_in v ON v.id = r.id
    WHERE (@firstYear IS NULL OR @activeYear IS NULL OR @activeYear < @firstYear)
      AND NOT EXISTS (SELECT 1 FROM dbo.department_members m
                      WHERE m.volunteer_id = v.id
                        AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT));

    SELECT id, registration_id FROM @result;
    `,
        (reqSql) => {
            reqSql.input("ownDraftId", sql.Int, Number.isInteger(ownDraftId) ? ownDraftId : null);
            reqSql.input("email", sql.NVarChar(255), trimmedEmail);
            reqSql.input("hash", sql.VarBinary(32), pwd.hash);
            reqSql.input("salt", sql.VarBinary(16), pwd.salt);
            reqSql.input("iter", sql.Int, pwd.iterations);
            reqSql.input("algo", sql.NVarChar(100), pwd.algo);
        },
    );

    return result.recordset?.[0] || null;
}
/**
 * Insert a "non-registered" draft with name + email.
 * @param {string} firstName
 * @param {string} lastName
 * @param {string|null} suffix
 * @param {string} email
 * @returns {Promise<any|null>}
 */
export async function insertDraftNameEmail(firstName, lastName, suffix, email) {
    const sqlText = `
    INSERT INTO dbo.volunteer_in (
      firstName,
      lastName,
      suffix,
      email,
      accountType,
      registration_status,
      last_step
    )
    OUTPUT inserted.id, inserted.registration_id, inserted.accountType
    VALUES (
      @firstName,
      @lastName,
      @suffix,
      @email,
      'non-registered',
      'draft',
      'nonProfile'
    );

    DECLARE @newId INT = SCOPE_IDENTITY();
    -- 3.15.0: from recruits.first_year a new person joins a department only
    -- when it confirms their request (Recruits); until then they are in the
    -- unassigned pool.
    DECLARE @firstYear INT = TRY_CAST((SELECT setting_value FROM dbo.convention_settings
                                       WHERE setting_key = N'recruits.first_year') AS INT);
    DECLARE @activeYear INT = (SELECT year FROM dbo.convention_years WHERE status = 'active');
    -- Department membership for the current department (Parking until a
    -- second department exists).
    INSERT INTO dbo.department_members (volunteer_id, department_id, active_current_year)
    SELECT v.id, CAST(SESSION_CONTEXT(N'department_id') AS INT), 0
    FROM dbo.volunteer_in v
    WHERE v.id = @newId
      AND (@firstYear IS NULL OR @activeYear IS NULL OR @activeYear < @firstYear);
  `;

    log("[dbSync.insertDraftNameEmail] inserting new draft:", {
        firstName,
        lastName,
        suffix,
        email,
    });

    const result = await exec(sqlText, (req) => {
        req.input("firstName", sql.NVarChar(100), firstName);
        req.input("lastName", sql.NVarChar(100), lastName);
        req.input("suffix", sql.NVarChar(20), suffix || null);
        req.input("email", sql.NVarChar(255), email);
    });

    const row = result.recordset?.[0] ?? null;
    log("[dbSync.insertDraftNameEmail] inserted row:", row);
    return row;
}

// ============================================================
// Draft Updates
// ============================================================

/**
 * Update draft name+email for a registrationId.
 * @param {string} registrationId
 * @param {string} firstName
 * @param {string} lastName
 * @param {string|null} suffix
 * @param {string} email
 * @returns {Promise<any|null>}
 */
export async function updateDraftNameEmail(
    registrationId,
    firstName,
    lastName,
    suffix,
    email,
) {
    const sqlText = `
    UPDATE dbo.volunteer_in
    SET
      firstName = @firstName,
      lastName = @lastName,
      suffix = @suffix,
      -- 3.23.0: a new email cancels a set-password link sent to the old one.
      pending_pass_reset = CASE WHEN ISNULL(email, N'') <> ISNULL(@email, N'') THEN 0 ELSE pending_pass_reset END,
      pending_pass_hash  = CASE WHEN ISNULL(email, N'') <> ISNULL(@email, N'') THEN NULL ELSE pending_pass_hash END,
      email = @email,
      last_step = 'nonProfile',
      last_updated = SYSUTCDATETIME()
    OUTPUT inserted.id, inserted.registration_id, inserted.accountType
    WHERE registration_id = @registrationId
      AND registration_status = 'draft';
  `;

    log("[dbSync.updateDraftNameEmail] registrationId:", registrationId, {
        firstName,
        lastName,
        suffix,
        email,
    });

    const result = await exec(sqlText, (req) => {
        req.input("registrationId", sql.UniqueIdentifier, registrationId);
        req.input("firstName", sql.NVarChar(100), firstName);
        req.input("lastName", sql.NVarChar(100), lastName);
        req.input("suffix", sql.NVarChar(20), suffix || null);
        req.input("email", sql.NVarChar(255), email);
    });

    const row = result.recordset?.[0] ?? null;
    log("[dbSync.updateDraftNameEmail] recordset:", row);
    return row;
}

/**
 * Update draft phone + SMS + (optionally) name.
 * @param {string} registrationId
 * @param {string|null} firstName
 * @param {string|null} lastName
 * @param {string|null} suffix
 * @param {string} phone
 * @param {boolean} smsCapable
 * @param {string|null} [whatsappid]
 * @param {boolean} [sharePhoneWithNeighbours]  (3.11.1) volunteer_in.share_phone_with_neighbours;
 *        anything but a boolean leaves it as it is (default on)
 * @returns {Promise<any|null>}
 */
export async function updateDraftNamePhone(
    registrationId,
    firstName,
    lastName,
    suffix,
    phone,
    smsCapable,
    whatsappid,
    sharePhoneWithNeighbours,
) {
    const sqlText = `
    UPDATE dbo.volunteer_in
    SET
      phone      = @phone,
      smsCapable = @smsCapable,
      whatsappid = @whatsappid,
      firstName  = COALESCE(@firstName, firstName),
      lastName   = COALESCE(@lastName, lastName),
      suffix     = COALESCE(@suffix,   suffix),
      share_phone_with_neighbours = COALESCE(@sharePhone, share_phone_with_neighbours),
      -- 3.14.0: when they last answered (skips that year's consent message).
      share_phone_answered_at = CASE WHEN @sharePhone IS NULL THEN share_phone_answered_at ELSE SYSUTCDATETIME() END,
      last_step  = 'volunteerIn',
      last_updated = SYSUTCDATETIME()
    OUTPUT inserted.id
    WHERE registration_id = @registrationId
      AND registration_status = 'draft';
  `;

    const result = await exec(sqlText, (req) => {
        req.input("registrationId", sql.UniqueIdentifier, registrationId);
        req.input("firstName", sql.NVarChar(100), firstName);
        req.input("lastName", sql.NVarChar(100), lastName);
        req.input("suffix", sql.NVarChar(20), suffix);
        req.input("phone", sql.NVarChar(50), phone);
        req.input("smsCapable", sql.Bit, Boolean(smsCapable));
        req.input("whatsappid", sql.NVarChar(96), whatsappid || null);
        req.input(
            "sharePhone",
            sql.Bit,
            typeof sharePhoneWithNeighbours === "boolean" ? (sharePhoneWithNeighbours ? 1 : 0) : null,
        );
    });

    return result.recordset?.[0] ?? null;
}

/**
 * Update draft personal info.
 * @param {string} registrationId
 * @param {{gender:string, dobirth:Date, stamina:number}} data
 * @returns {Promise<any|null>}
 */
export async function updateDraftPersonalInfo(registrationId, data) {
    const { gender, dobirth, stamina } = data;

    const sqlText = `
    UPDATE dbo.volunteer_in
    SET
      gender     = @gender,
      dobirth    = @dobirth,
      stamina    = @stamina,
      last_step  = 'personalInfo',
      last_updated = SYSUTCDATETIME()
    WHERE registration_id = @registrationId
      AND registration_status = 'draft';
  `;

    const result = await exec(sqlText, (req) => {
        req.input("registrationId", sql.UniqueIdentifier, registrationId);
        req.input("gender", sql.NVarChar(20), gender);
        req.input("dobirth", sql.Date, dobirth);
        req.input("stamina", sql.Int, stamina);
    });

    return result.recordset?.[0] ?? null;
}

/**
 * Update draft congregation info.
 * @param {string} registrationId
 * @param {{assignedToConv:boolean, congregation:string, attendExtra:boolean}} data
 * @returns {Promise<any|null>}
 */
export async function updateDraftCongregationInfo(registrationId, data) {
    let { assignedToConv, congregation, attendExtra } = data;

    // Normalize
    const trimmed =
        typeof congregation === "string" ? congregation.trim() : congregation;

    // If assignedToConv is true, NEVER allow blank congregation through.
    // This protects you even if some route or autosave accidentally sends "".
    if (assignedToConv) {
        if (!trimmed) {
            // You have two design choices:

            // 1) Hard fail (my recommended for drafts):
            throw new Error(
                "updateDraftCongregationInfo: blank congregation is not allowed when assignedToConv is true",
            );

            // 2) Or silently keep congregation as NULL and treat as unassigned:
            // assignedToConv = false;
            // congregation = null;
        } else {
            congregation = trimmed;
        }
    } else {
        // Visiting congregation or "no congregation assigned" path:
        // it's OK for congregation to be null here, because your route
        // already builds `${city}, ${state} - ${lang}` when required.
        congregation = trimmed || null;
    }

    const sqlText = `
    UPDATE dbo.volunteer_in
    SET
      assignedToConv = @assignedToConv,
      congregation   = @congregation,
      attendExtra    = @attendExtra,
      last_step      = 'congregationInfo',
      last_updated   = SYSUTCDATETIME()
    WHERE registration_id = @registrationId
      AND registration_status = 'draft';
  `;

    const result = await exec(sqlText, (req) => {
        req.input("registrationId", sql.UniqueIdentifier, registrationId);
        req.input("assignedToConv", sql.Bit, assignedToConv);
        req.input("congregation", sql.NVarChar(150), congregation);
        req.input("attendExtra", sql.Bit, attendExtra);
    });

    return result.recordset?.[0] ?? null;
}

/**
 * Update draft spiritual privileges.
 * @param {string} registrationId
 * @param {string[]} privilegeList
 * @returns {Promise<any|null>}
 */
export async function updateDraftSpiritualInfo(registrationId, privilegeList) {
    const privilegesOptions = [
        "auxPioneer",
        "regPioneer",
        "specPioneer",
        "minServ",
        "elder",
        "sfs",
    ];

    const sqlText = `
    UPDATE dbo.volunteer_in
    SET
      auxPioneer  = @auxPioneer,
      regPioneer  = @regPioneer,
      specPioneer = @specPioneer,
      minServ     = @minServ,
      elder       = @elder,
      sfs         = @sfs,
      last_step   = 'spiritualInfo',
      last_updated = SYSUTCDATETIME()
    WHERE registration_id = @registrationId
      AND registration_status = 'draft';
  `;

    const result = await exec(sqlText, (req) => {
        req.input("registrationId", sql.UniqueIdentifier, registrationId);
        for (const privilege of privilegesOptions) {
            req.input(privilege, sql.Bit, privilegeList.includes(privilege));
        }
    });

    return result.recordset?.[0] ?? null;
}

/**
 * Update draft notes.
 * @param {string} registrationId
 * @param {string} notes
 * @returns {Promise<any|null>}
 */
export async function updateDraftNotes(registrationId, notes) {
    const sqlText = `
    UPDATE dbo.volunteer_in
    SET last_step  = 'notes',
        last_updated = SYSUTCDATETIME()
    WHERE registration_id = @registrationId
      AND registration_status = 'draft';

    -- The intake note lives on volunteer_notes for the current department
    -- (registration is signed out, so department 1 until a choice exists).
    MERGE dbo.volunteer_notes AS t
    USING (SELECT v.id AS volunteer_id, CAST(SESSION_CONTEXT(N'department_id') AS INT) AS department_id
           FROM dbo.volunteer_in v WHERE v.registration_id = @registrationId AND v.registration_status = 'draft') AS s
    ON t.volunteer_id = s.volunteer_id AND t.department_id = s.department_id
    WHEN MATCHED THEN
        UPDATE SET note = @notes, updated_at = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN
        INSERT (volunteer_id, department_id, note)
        VALUES (s.volunteer_id, s.department_id, @notes);
  `;

    const result = await exec(sqlText, (req) => {
        req.input("registrationId", sql.UniqueIdentifier, registrationId);
        req.input("notes", sql.VarChar(2048), notes);
    });

    return result.recordset?.[0] ?? null;
}

/**
 * Mark a draft registration as completed.
 * @param {string} registrationId
 * @returns {Promise<boolean>}
 */
export async function markDraftCompleted(registrationId) {
    if (!registrationId) {
        throw new Error("markDraftCompleted: registrationId is required");
    }

    const sqlText = `
    UPDATE dbo.volunteer_in
    SET registration_status = 'completed',
        registration_completed_at = COALESCE(registration_completed_at, SYSUTCDATETIME()),
        -- Just filled in, so checked for this year (3.27.0).
        details_checked_year = COALESCE((SELECT MAX(year) FROM dbo.convention_years WHERE status = 'active'), details_checked_year),
        details_checked_at   = SYSUTCDATETIME(),
        details_checked_by   = N'sign-up',
        last_seen_version    = @newsVersion, -- nothing is news to a new account (3.28.0)
        last_updated = SYSUTCDATETIME()
    WHERE registration_id = @registrationId;
  `;

    const result = await exec(sqlText, (req) => {
        req.input("registrationId", sql.UniqueIdentifier, registrationId);
        req.input("newsVersion", sql.NVarChar(20), WHATS_NEW[0].version);
    });

    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((sum, n) => sum + n, 0)
        : result.rowsAffected || 0;

    return affected > 0;
}


// ============================================================
// Registered Volunteer Updates (My Account)
// ============================================================

/**
 * Update core contact info for a real user.
 *
 * `smsShiftAlertsOptIn` is optional: pass a boolean to set the column, or
 * omit (or pass undefined/null) to leave the existing value untouched. This
 * lets generic PATCH-style callers update only the fields they care about
 * without clobbering the shift-alert preference.
 *
 * @param {number} id
 * `sharePhoneWithNeighbours` (3.11.0) works the same way: a boolean sets
 * volunteer_in.share_phone_with_neighbours, anything else leaves it.
 *
 * @param {{
 *   email: string,
 *   phone: string,
 *   smsCapable: boolean,
 *   whatsappid?: string | null,
 *   smsShiftAlertsOptIn?: boolean | null,
 *   sharePhoneWithNeighbours?: boolean | null
 * }} contact
 * @param {string} [editedBy]
 * @returns {Promise<import("mssql").IResult<any>>}
 */
export async function updateUserContact(
    id,
    { email, phone, smsCapable, whatsappid, smsShiftAlertsOptIn, sharePhoneWithNeighbours },
    editedBy,
) {
    // Phone numbers are compared by their digits, so "(518) 555-0142" and
    // "5185550142" count as the same.
    const digits = (value) =>
        `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(${value}, N''), N'(', N''), N')', N''), N'-', N''), N' ', N''), N'.', N''), N'+', N'')`;
    const contactChanged =
        `(ISNULL(email, N'') <> ISNULL(@email, N'') OR ${digits("phone")} <> ${digits("@phone")})`;

    const tsql = `
    UPDATE dbo.volunteer_in
    SET email                   = @email,
        phone                   = @phone,
        -- 3.25.1: left out = unchanged. The oversight page doesn't show these
        -- two, and saving there used to clear them (and so stop texts).
        smsCapable              = COALESCE(@smsCapable, smsCapable),
        whatsappid              = CASE WHEN @setWhatsapp = 1 THEN @whatsappid ELSE whatsappid END,
        sms_shift_alerts_opt_in = COALESCE(@smsShiftAlertsOptIn, sms_shift_alerts_opt_in),
        share_phone_with_neighbours = COALESCE(@sharePhone, share_phone_with_neighbours),
        -- 3.14.0: when they last answered (skips that year's consent message).
        share_phone_answered_at = CASE WHEN @sharePhone IS NULL THEN share_phone_answered_at ELSE SYSUTCDATETIME() END,
        -- 3.23.0: a new email or phone number cancels a set-password link sent
        -- to the old one. (SET reads the values from before this update.)
        pending_pass_reset      = CASE WHEN ${contactChanged} THEN 0 ELSE pending_pass_reset END,
        pending_pass_hash       = CASE WHEN ${contactChanged} THEN NULL ELSE pending_pass_hash END,
        last_updated            = SYSUTCDATETIME(),
        edited_by               = @editedBy
    WHERE id = @id;
  `;

    return exec(tsql, (req) => {
        req.input("email", sql.NVarChar(255), email);
        req.input("phone", sql.NVarChar(50), phone);
        req.input("smsCapable", sql.Bit, typeof smsCapable === "boolean" ? (smsCapable ? 1 : 0) : null);
        req.input("setWhatsapp", sql.Bit, whatsappid === undefined ? 0 : 1);
        req.input(
            "whatsappid",
            sql.NVarChar(96),
            typeof whatsappid === "string" && whatsappid.trim() !== ""
                ? whatsappid
                : null,
        );
        // null → keep current column value (COALESCE in SQL); true/false → set.
        req.input(
            "smsShiftAlertsOptIn",
            sql.Bit,
            typeof smsShiftAlertsOptIn === "boolean"
                ? (smsShiftAlertsOptIn ? 1 : 0)
                : null,
        );
        req.input(
            "sharePhone",
            sql.Bit,
            typeof sharePhoneWithNeighbours === "boolean"
                ? (sharePhoneWithNeighbours ? 1 : 0)
                : null,
        );
        req.input("editedBy", sql.NVarChar(50), editedBy || null);
        req.input("id", sql.Int, id);
    });
}

/**
 * Update personal info (DOB, gender, stamina) for real user.
 * @param {number} id
 * @param {{dobirthRaw?:string,genderRaw?:string,staminaRaw?:string}} param1
 * @param {string} [editedBy]
 * @returns {Promise<import("mssql").IResult<any>>}
 */
/**
 * Update personal info (DOB, gender, stamina) for a volunteer.
 *
 * @param {number} id
 * @param {{dobirthRaw?: string|null, genderRaw?: string|null, staminaRaw?: string|null}} personal
 * @param {string} [editedBy]
 * @returns {Promise<import("mssql").IResult<any>>}
 */
export async function updateUserPersonal(id, personal, editedBy) {
    const { dobirthRaw, genderRaw, staminaRaw } = personal || {};

    const tsql = `
    UPDATE dbo.volunteer_in
    SET
      dobirth      = @dobirth,
      gender       = @gender,
      stamina      = @stamina,
      last_updated = SYSUTCDATETIME(),
      edited_by    = @editedBy
    WHERE id = @id;
  `;

    return exec(tsql, (req) => {
        // DOB: convert YYYY-MM-DD → DATE or NULL
        req.input("dobirth", sql.Date, dobirthRaw ? new Date(dobirthRaw) : null);

        req.input("gender", sql.NVarChar(20), genderRaw || null);

        req.input("stamina", sql.Int, staminaRaw ? Number(staminaRaw) : null);

        req.input("editedBy", sql.NVarChar(50), editedBy || null);
        req.input("id", sql.Int, id);
    });
}

/**
 * Update congregation info for real user (assigned/visiting/extra session).
 * @param {number} id
 * @param {{
 *   congAssigned?:string,
 *   congregation?:string,
 *   congregationOtherCity?:string,
 *   congregationOtherState?:string,
 *   congregationOtherLang?:string,
 *   extraAttend?:string
 * }} param1
 * @param {string} [editedBy]
 * @returns {Promise<import("mssql").IResult<any>>}
 */
export async function updateUserCongregation(
    id,
    {
        congAssigned,
        congregation,
        congregationOtherCity,
        congregationOtherState,
        congregationOtherLang,
        extraAttend,
    },
    editedBy,
) {
    const assignedToConv = congAssigned === "yes";

    /** @type {string|null} */
    let congregationValue = null;

    if (assignedToConv) {
        congregationValue = congregation || null;
    } else {
        const city = (congregationOtherCity || "").trim();
        const state = (congregationOtherState || "").trim();
        const lang = (congregationOtherLang || "").trim();

        if (city || state || lang) {
            const left = state ? `${city}, ${state}` : city;
            congregationValue = lang ? `${left} - ${lang}` : left;
        } else {
            congregationValue = null;
        }
    }

    const attendExtra = extraAttend === "yes";

    const tsql = `
    UPDATE dbo.volunteer_in
    SET assignedToConv = @assignedToConv,
        congregation   = @congregation,
        attendExtra    = @attendExtra,
        last_updated   = SYSUTCDATETIME(),
        edited_by      = @editedBy
    WHERE id = @id;
  `;

    return exec(tsql, (req) => {
        req.input("assignedToConv", sql.Bit, assignedToConv ? 1 : 0);
        req.input("congregation", sql.NVarChar(255), congregationValue);
        req.input("attendExtra", sql.Bit, attendExtra ? 1 : 0);
        req.input("editedBy", sql.NVarChar(50), editedBy || null);
        req.input("id", sql.Int, id);
    });
}

/**
 * Update spiritual privileges (aux/reg/spec/minServ/elder/sfs) for real user.
 * @param {number} id
 * @param {string[]|string} [privileges=[]]
 * @param {string} [editedBy]
 * @returns {Promise<import("mssql").IResult<any>>}
 */
export async function updateUserSpiritual(id, privileges = [], editedBy) {
    const arr = Array.isArray(privileges) ? privileges : [privileges];
    const set = new Set(arr);

    const auxPioneer = set.has("auxPioneer");
    const regPioneer = set.has("regPioneer");
    const specPioneer = set.has("specPioneer");
    const minServ = set.has("minServ");
    const elder = set.has("elder");
    const sfs = set.has("sfs");

    const tsql = `
    UPDATE dbo.volunteer_in
    SET auxPioneer  = @auxPioneer,
        regPioneer  = @regPioneer,
        specPioneer = @specPioneer,
        minServ     = @minServ,
        elder       = @elder,
        sfs         = @sfs,
        last_updated = SYSUTCDATETIME(),
        edited_by    = @editedBy
    WHERE id = @id;
  `;

    return exec(tsql, (req) => {
        req.input("auxPioneer", sql.Bit, auxPioneer ? 1 : 0);
        req.input("regPioneer", sql.Bit, regPioneer ? 1 : 0);
        req.input("specPioneer", sql.Bit, specPioneer ? 1 : 0);
        req.input("minServ", sql.Bit, minServ ? 1 : 0);
        req.input("elder", sql.Bit, elder ? 1 : 0);
        req.input("sfs", sql.Bit, sfs ? 1 : 0);
        req.input("editedBy", sql.NVarChar(50), editedBy || null);
        req.input("id", sql.Int, id);
    });
}

/**
 * Update notes for real user. Leading and trailing whitespace is trimmed,
 * and an all-blank note is stored as NULL. Saving the same words again leaves
 * updated_at alone, so last year's note stays last year's (3.31.2).
 * @param {number} id
 * @param {string} notes
 * @param {string} [editedBy]
 * @returns {Promise<import("mssql").IResult<any>>}
 */
export async function updateUserNotes(id, notes, editedBy) {
    const trimmed = typeof notes === "string" ? notes.trim() : notes;

    const tsql = `
    UPDATE dbo.volunteer_in
    SET last_updated = SYSUTCDATETIME(),
        edited_by    = @editedBy
    WHERE id = @id;

    -- The intake note lives on volunteer_notes for the current department.
    MERGE dbo.volunteer_notes AS t
    USING (SELECT v.id AS volunteer_id, CAST(SESSION_CONTEXT(N'department_id') AS INT) AS department_id
           FROM dbo.volunteer_in v WHERE v.id = @id) AS s
    ON t.volunteer_id = s.volunteer_id AND t.department_id = s.department_id
    WHEN MATCHED THEN
        -- 3.31.2: saving the same words again doesn't make it a new note.
        UPDATE SET note = @notes,
                   updated_at = CASE WHEN REPLACE(ISNULL(t.note, N''), CHAR(13), N'') = REPLACE(ISNULL(@notes, N''), CHAR(13), N'') COLLATE Latin1_General_BIN2
                                     THEN t.updated_at ELSE SYSUTCDATETIME() END
    WHEN NOT MATCHED THEN
        INSERT (volunteer_id, department_id, note)
        VALUES (s.volunteer_id, s.department_id, @notes);
  `;

    return exec(tsql, (req) => {
        req.input("notes", sql.NVarChar(sql.MAX), trimmed || null);
        req.input("editedBy", sql.NVarChar(50), editedBy || null);
        req.input("id", sql.Int, id);
    });
}

/**
 * Update password for an existing volunteer (My Account & reset).
 *
 * @param {number} id
 * @param {{hash:Buffer, salt:Buffer, iterations:number, algo:string}} pwd
 * @param {string} editedBy
 */
export async function updateUserPassword(id, pwd, editedBy) {
    await exec(
        `
    UPDATE dbo.volunteer_in
    SET
      passwordHash = @hash,
      passwordSalt = @salt,
      passwordIter = @iter,
      passwordAlgo = @algo,
      -- 3.14.0: a password makes a full account. Before this, someone who
      -- set a password through /upgrade stayed 'non-registered', and sign-in
      -- (accountType = 'registered' only) never found them.
      accountType  = 'registered',
      last_updated = SYSUTCDATETIME(),
      edited_by    = @editedBy
    WHERE id = @id;
    `,
        (reqSql) => {
            reqSql.input("id", sql.Int, id);
            reqSql.input("hash", sql.VarBinary(32), pwd.hash);
            reqSql.input("salt", sql.VarBinary(16), pwd.salt);
            reqSql.input("iter", sql.Int, pwd.iterations);
            reqSql.input("algo", sql.NVarChar(100), pwd.algo);
            reqSql.input("editedBy", sql.NVarChar(50), editedBy || null);
        },
    );
}

// ============================================================
// Duplicate Checks
// ============================================================

/**
 * Check if a name (first, last, suffix) exists in non-archived records.
 * @param {string} firstName
 * @param {string} lastName
 * @param {string|null} suffix
 * @param {string|null} [excludeRegistrationId=null]
 * @returns {Promise<boolean>}
 */
export async function nameExists(
    firstName,
    lastName,
    suffix,
    excludeRegistrationId = null,
) {
    const sqlText = `
    SELECT 1
    FROM dbo.volunteer_in
    WHERE firstName = @firstName
      AND lastName = @lastName
      AND ISNULL(suffix, '') = ISNULL(@suffix, '')
      AND registration_status <> 'archived'
      AND (
        @excludeRegistrationId IS NULL
        OR registration_id <> @excludeRegistrationId
      );
  `;

    const res = await exec(sqlText, (req) => {
        req.input("firstName", sql.NVarChar(100), firstName);
        req.input("lastName", sql.NVarChar(100), lastName);
        req.input("suffix", sql.NVarChar(20), suffix || null);
        req.input(
            "excludeRegistrationId",
            sql.UniqueIdentifier,
            excludeRegistrationId,
        );
    });

    return res.recordset.length > 0;
}

/**
 * SQL for a phone column or parameter as digits only, without a leading 1
 * (3.25.1), so "(518) 555-0142", "518-555-0142" and "+15185550142" are the
 * same number. phoneKey() in lib/contactChecks.js does the same in JS.
 *
 * @param {string} value  A column or @parameter, never user input.
 * @returns {string}
 */
export function phoneDigitsSql(value) {
    const digits = `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(${value}, N''), N'(', N''), N')', N''), N'-', N''), N' ', N''), N'.', N''), N'+', N'')`;
    return `(CASE WHEN LEN(${digits}) = 11 AND LEFT(${digits}, 1) = N'1' THEN RIGHT(${digits}, 10) ELSE ${digits} END)`;
}

/**
 * Check if a phone exists in non-archived records. Compared by digits
 * (3.25.1); before, only the same formatting matched.
 * @param {string} phone
 * @param {string|null} [excludeRegistrationId=null]
 * @returns {Promise<boolean>}
 */
export async function phoneExists(phone, excludeRegistrationId = null) {
    const sqlText = `
    SELECT 1
    FROM dbo.volunteer_in
    WHERE ${phoneDigitsSql("phone")} = ${phoneDigitsSql("@phone")}
      AND ${phoneDigitsSql("@phone")} <> N''
      AND registration_status <> 'archived'
      AND (
        @excludeRegistrationId IS NULL
        OR registration_id <> @excludeRegistrationId
      );
  `;

    const res = await exec(sqlText, (req) => {
        req.input("phone", sql.NVarChar(50), phone);
        req.input(
            "excludeRegistrationId",
            sql.UniqueIdentifier,
            excludeRegistrationId,
        );
    });

    return res.recordset.length > 0;
}

// REPLACE WITH:
/**
 * Check whether an email address is already registered in the system.
 *
 * @param {string} email - The email address to check.
 * @param {string|null} [excludeRegistrationId=null] - A registration_id to
 *   exclude from the check (used to allow a draft to re-validate its own email).
 * @param {boolean} [excludeDrafts=false] - When true, draft-status rows are
 *   excluded from the check, allowing a new submission to overwrite an
 *   abandoned draft with the same email.
 * @returns {Promise<boolean>}
 */
export async function emailExists(email, excludeRegistrationId = null, excludeDrafts = false) {
    const sqlText = `
    SELECT 1
    FROM dbo.volunteer_in
    WHERE email = @email
      AND registration_status <> 'archived'
      AND (
        @excludeRegistrationId IS NULL
        OR registration_id <> @excludeRegistrationId
      )
      AND (
        @excludeDrafts = 0
        OR registration_status <> 'draft'
      );
  `;

    const res = await exec(sqlText, (req) => {
        req.input("email", sql.NVarChar(255), email);
        req.input(
            "excludeRegistrationId",
            sql.UniqueIdentifier,
            excludeRegistrationId,
        );
        req.input("excludeDrafts", sql.Bit, excludeDrafts ? 1 : 0);
    });

    return res.recordset.length > 0;
}
/**
 * Look up an existing draft registration by email address.
 * Used to recover a lost session when a non-registered user returns
 * after their session has expired.
 *
 * @param {string} email
 * @returns {Promise<{id: number, registration_id: string, firstName: string, lastName: string, suffix: string|null} | null>}
 */
export async function getDraftByEmail(email) {
    const trimmedEmail = (email || "").trim().toLowerCase();
    if (!trimmedEmail) return null;

    const result = await exec(
        `
    SELECT TOP (1) id, registration_id, firstName, lastName, suffix
    FROM dbo.volunteer_in
    WHERE email = @email
      AND registration_status = 'draft';
    `,
        (req) => {
            req.input("email", sql.NVarChar(255), trimmedEmail);
        },
    );

    return result.recordset?.[0] || null;
}

/**
 * Check if either full name+suffix OR phone exists.
 * @param {string} firstName
 * @param {string} lastName
 * @param {string} phone
 * @param {string} suffix
 * @returns {Promise<any|null>}
 */
export async function namePhoneExists(firstName, lastName, phone, suffix) {
    const tsql = `
    SELECT TOP (1) id
    FROM dbo.volunteer_in
    WHERE (firstName = @firstName AND lastName = @lastName AND suffix = @suffix)
       OR (phone = @phone);
  `;

    const res = await exec(tsql, (req) => {
        req.input("firstName", sql.NVarChar(50), firstName);
        req.input("lastName", sql.NVarChar(50), lastName);
        req.input("suffix", sql.NVarChar(50), suffix);
        req.input("phone", sql.NVarChar(50), phone);
    });

    return res.recordset?.[0] ?? null;
}

// ============================================================
// Congregations
// ============================================================

/** Whether this year's congregation list is still waited for (3.27.0). */
const LIST_PENDING_SQL = `EXISTS (SELECT 1 FROM dbo.convention_settings
        WHERE setting_key = N'congregations.list_pending' AND setting_value = N'1')`;

/**
 * SQL: whether a volunteer's congregation can't go to Decently, which uses the
 * same list (3.29.0): they have none, or it is assigned to the convention and
 * not on the list. While the list is waited for, any known one passes.
 *
 * @param {string} v  Alias of volunteer_in.
 * @returns {string} An expression, 1 or 0.
 */
function congregationHeldSql(v) {
    return `CASE WHEN LTRIM(RTRIM(ISNULL(${v}.congregation, ''))) = ''
                   OR (${v}.assignedToConv = 1 AND NOT EXISTS (
                       SELECT 1 FROM dbo.congregations hc
                       WHERE (hc.attending = 1 OR ${LIST_PENDING_SQL})
                         AND ${v}.congregation = CONCAT(hc.Congregation, N', ', hc.State)))
                 THEN 1 ELSE 0 END`;
}

/**
 * The congregations attending, as "Congregation, State": what people choose
 * from. While this year's list is waited for, every one the site knows (3.29.0).
 * Since 3.26.0 those marked not attending on the Congregations page are
 * left out; a page shows someone's own one even when it isn't here.
 * @returns {Promise<string[]>}
 */
export async function getCongregations() {
    const tsql = `SELECT * FROM dbo.congregations WHERE (attending = 1 OR ${LIST_PENDING_SQL}) AND congregation IS NOT NULL AND LTRIM(RTRIM(congregation)) <> '' ORDER BY congregation`;

    try {
        const res = await exec(tsql);
        return (
            res.recordset?.map((item) => `${item.Congregation}, ${item.State}`) ?? []
        );
    } catch (error) {
        logError("Database query failed:", error);
        return [];
    }
}

/** @type {Promise<string[]>} */
export const congregations = getCongregations();

// ============================================================
// Diagnostics
// ============================================================

/**
 * Return DB identity (for diagnostics).
 * @returns {Promise<any>}
 */
export async function dbWhoAmI() {
    return whoAmI();
}

/**
 * Return DB health probe.
 * @returns {Promise<any>}
 */
export async function dbHealth() {
    return healthProbe();
}

// ============================================================
// Crews
// ============================================================

/**
 * Replace a volunteer's crews in the current department (3.3.0; was
 * updateVolunteerCrews() writing the volunteer_in.crew_* columns) — the
 * Edit Volunteer page's crew checkboxes. Only the department's active
 * crews change: a crew left out of `categoryIds` is removed, one in it is
 * added. Membership of an inactive crew is kept as it is. Ids that aren't
 * an active crew of the department are ignored.
 *
 * @param {number}   volunteerId
 * @param {number[]} categoryIds Crews (scheduler_categories ids) they should be on.
 * @param {number|null} userId  Who made the change (volunteer_crews.added_by).
 * @returns {Promise<boolean>} False when the volunteer isn't a (non-deleted)
 *          member of the department.
 */
export async function setVolunteerCrews(volunteerId, categoryIds, userId) {
    const ids = [...new Set((categoryIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    const result = await exec(
        `SET XACT_ABORT ON;
         DECLARE @dept INT = CAST(SESSION_CONTEXT(N'department_id') AS INT);
         DECLARE @ok BIT = 0;
         DECLARE @want TABLE (id INT PRIMARY KEY);
         INSERT INTO @want (id) SELECT DISTINCT id FROM OPENJSON(@ids) WITH (id INT '$');

         IF EXISTS (SELECT 1 FROM dbo.department_members m
                    JOIN dbo.volunteer_in v ON v.id = m.volunteer_id
                    WHERE m.volunteer_id = @vid AND m.department_id = @dept
                      AND v.registration_status <> 'deleted')
         BEGIN
             SET @ok = 1;
             BEGIN TRANSACTION;

             DELETE vc
             FROM dbo.volunteer_crews vc
             JOIN dbo.scheduler_categories sc ON sc.id = vc.category_id
             WHERE vc.volunteer_id = @vid
               AND sc.department_id = @dept
               AND sc.active = 1
               AND vc.category_id NOT IN (SELECT id FROM @want);

             INSERT INTO dbo.volunteer_crews (volunteer_id, category_id, department_id, added_by)
             SELECT @vid, sc.id, sc.department_id, @uid
             FROM dbo.scheduler_categories sc
             JOIN @want w ON w.id = sc.id
             WHERE sc.department_id = @dept
               AND sc.active = 1
               AND NOT EXISTS (SELECT 1 FROM dbo.volunteer_crews vc
                               WHERE vc.volunteer_id = @vid AND vc.category_id = sc.id);

             COMMIT TRANSACTION;
         END

         SELECT @ok AS ok;`,
        (req) => {
            req.input('vid', sql.Int, volunteerId);
            req.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids));
            req.input('uid', sql.Int, Number.isInteger(userId) ? userId : null);
        },
    );
    return !!result.recordset?.[0]?.ok;
}

/**
 * SQL for a column holding a volunteer's crews in the current department
 * as a comma-separated list of scheduler_categories ids (3.3.0; RLS keeps
 * volunteer_crews to the department). Read it back with parseIdList().
 *
 * @param {string} volunteerIdExpr SQL expression for the volunteer id, e.g. "v.id".
 * @param {string} [as="crew_ids"] Column alias.
 * @returns {string}
 */
function crewIdsSql(volunteerIdExpr, as = 'crew_ids') {
    return `(SELECT STRING_AGG(CAST(vc.category_id AS NVARCHAR(12)), N',')
             FROM dbo.volunteer_crews vc
             WHERE vc.volunteer_id = ${volunteerIdExpr}) AS ${as}`;
}

/**
 * The crews (scheduler_categories ids) a volunteer is on in the current
 * department (3.3.0) — the Edit Volunteer page's ticked crew boxes.
 *
 * @param {number} volunteerId
 * @returns {Promise<number[]>}
 */
export async function getVolunteerCrewIds(volunteerId) {
    const result = await exec(
        `SELECT category_id FROM dbo.volunteer_crews WHERE volunteer_id = @vid;`,
        (req) => { req.input('vid', sql.Int, volunteerId); },
    );
    return (result.recordset || []).map((r) => r.category_id);
}

/**
 * SQL for an OUTER APPLY that summarises one member's access in a
 * department (phase 3d-8c, replaces reading department_members.role):
 *
 *   ps.position_names  their active positions, "A, B" in display order
 *   ps.top_tier        highest tier among them (department admin = 4), NULL if none
 *   ps.can_lead        1 when they hold shifts.lead (position or grant in force)
 *   ps.top_position    name of their highest-tier position (ties by display order), NULL if none
 *   ps.role_tier       highest tier among their operational positions — below 4 and not
 *                      department admin, so Admin / Assistant Admin don't count (3.0.1,
 *                      used by the Scheduler); NULL if none
 *   ps.role_position   name of that position (ties by display order), NULL if none
 *
 * Put it after the FROM/JOIN lines and before WHERE.
 *
 * @param {string} m  Alias of the dbo.department_members row (volunteer_id, department_id).
 * @returns {string}
 */
function positionSummarySql(m) {
    return `OUTER APPLY (
        SELECT
            STUFF((SELECT N', ' + p.name
                   FROM dbo.member_positions mp
                   JOIN dbo.positions p ON p.id = mp.position_id AND p.active = 1
                   WHERE mp.volunteer_id = ${m}.volunteer_id AND mp.department_id = ${m}.department_id
                   ORDER BY p.sort_order, p.name
                   FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 2, N'') AS position_names,
            (SELECT MAX(CASE WHEN p.is_department_admin = 1 THEN 4 ELSE ISNULL(p.tier, 1) END)
             FROM dbo.member_positions mp
             JOIN dbo.positions p ON p.id = mp.position_id AND p.active = 1
             WHERE mp.volunteer_id = ${m}.volunteer_id AND mp.department_id = ${m}.department_id) AS top_tier,
            (SELECT TOP 1 p.name
             FROM dbo.member_positions mp
             JOIN dbo.positions p ON p.id = mp.position_id AND p.active = 1
             WHERE mp.volunteer_id = ${m}.volunteer_id AND mp.department_id = ${m}.department_id
             ORDER BY CASE WHEN p.is_department_admin = 1 THEN 4 ELSE ISNULL(p.tier, 1) END DESC,
                      p.sort_order, p.name) AS top_position,
            (SELECT MAX(ISNULL(p.tier, 1))
             FROM dbo.member_positions mp
             JOIN dbo.positions p ON p.id = mp.position_id AND p.active = 1
             WHERE mp.volunteer_id = ${m}.volunteer_id AND mp.department_id = ${m}.department_id
               AND ISNULL(p.is_department_admin, 0) = 0 AND ISNULL(p.tier, 1) < 4) AS role_tier,
            (SELECT TOP 1 p.name
             FROM dbo.member_positions mp
             JOIN dbo.positions p ON p.id = mp.position_id AND p.active = 1
             WHERE mp.volunteer_id = ${m}.volunteer_id AND mp.department_id = ${m}.department_id
               AND ISNULL(p.is_department_admin, 0) = 0 AND ISNULL(p.tier, 1) < 4
             ORDER BY ISNULL(p.tier, 1) DESC, p.sort_order, p.name) AS role_position,
            CASE WHEN EXISTS (SELECT 1
                              FROM dbo.member_positions mp
                              JOIN dbo.positions p ON p.id = mp.position_id AND p.active = 1
                              JOIN dbo.position_permissions pp ON pp.position_id = p.id
                              WHERE mp.volunteer_id = ${m}.volunteer_id AND mp.department_id = ${m}.department_id
                                AND pp.permission_key = N'shifts.lead')
                   OR EXISTS (SELECT 1
                              FROM dbo.member_permissions g
                              WHERE g.volunteer_id = ${m}.volunteer_id AND g.department_id = ${m}.department_id
                                AND g.permission_key = N'shifts.lead'
                                AND (g.expires_at IS NULL OR g.expires_at > SYSUTCDATETIME()))
                 THEN 1 ELSE 0 END AS can_lead
    ) ps`;
}

/**
 * The access fields positionSummarySql() adds, as returned to callers.
 *
 * @param {{ position_names?: string|null, top_tier?: number|null, can_lead?: number|boolean|null,
 *            top_position?: string|null, role_tier?: number|null, role_position?: string|null }} r
 * @returns {{ positions: string, tier: number, canLead: boolean, topPosition: string,
 *            roleTier: number, rolePosition: string }}
 *          tier 0 = no position; topPosition '' when the query didn't select it.
 *          roleTier / rolePosition leave out admin-type positions (3.0.1): 0 / '' when the
 *          person holds none, or when the query didn't select them.
 */
function positionSummaryFields(r) {
    return {
        positions: r.position_names || '',
        tier: r.top_tier == null ? 0 : Number(r.top_tier),
        canLead: r.can_lead === 1 || r.can_lead === true,
        topPosition: r.top_position || '',
        roleTier: r.role_tier == null ? 0 : Number(r.role_tier),
        rolePosition: r.role_position || '',
    };
}

/**
 * Find potential duplicate volunteers before creating a new account.
 *
 * Matches on any of:
 *  - Exact email match (highest signal)
 *  - Exact phone match (digits only)
 *  - Same first + last name (case-insensitive)
 *
 * Returns non-archived records only.
 *
 * @param {{
 *   firstName: string,
 *   lastName: string,
 *   phone?: string|null,
 *   email: string,
 * }} data
 * @returns {Promise<Array<{
 *   id: number,
 *   firstName: string|null,
 *   lastName: string|null,
 *   suffix: string|null,
 *   email: string|null,
 *   phone: string|null,
 *   registration_status: string,
 *   positions: string|null,   position names in the current department (3d-8c; was role)
 *   matchReason: string,
 * }>>}
 */
export async function findPotentialDuplicates({
    firstName,
    lastName,
    phone,
    email,
}) {
    // Normalize phone to digits only for comparison
    const phoneDigits = (phone || "").replace(/\D+/g, "").replace(/^1(?=\d{10}$)/, "") || null;

    const tsql = `
        SELECT
            v.id,
            v.firstName,
            v.lastName,
            v.suffix,
            v.email,
            v.phone,
            v.registration_status,
            ps.position_names AS positions,
            CASE
                WHEN LOWER(v.email) = LOWER(@email) THEN 'email'
                WHEN @phoneDigits IS NOT NULL
                     AND LEN(@phoneDigits) >= 10
                     AND ${phoneDigitsSql("v.phone")} = @phoneDigits THEN 'phone'
                ELSE 'name'
            END AS matchReason
        FROM dbo.volunteer_in v
        LEFT JOIN dbo.department_members m
          ON m.volunteer_id = v.id AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
        ${positionSummarySql("m")}
        WHERE v.registration_status <> 'archived'
          AND (
              LOWER(v.email) = LOWER(@email)
              OR (
                  @phoneDigits IS NOT NULL
                  AND LEN(@phoneDigits) >= 10
                  AND ${phoneDigitsSql("v.phone")} = @phoneDigits
              )
              OR (
                  LOWER(v.firstName) = LOWER(@firstName)
                  AND LOWER(v.lastName) = LOWER(@lastName)
              )
          )
        ORDER BY
            CASE
                WHEN LOWER(v.email) = LOWER(@email) THEN 0
                WHEN @phoneDigits IS NOT NULL
                     AND ${phoneDigitsSql("v.phone")} = @phoneDigits THEN 1
                ELSE 2
            END,
            lastName,
            firstName;
    `;

    const result = await exec(tsql, (req) => {
        req.input("email", sql.NVarChar(255), email.trim().toLowerCase());
        req.input("phoneDigits", sql.NVarChar(20), phoneDigits);
        req.input("firstName", sql.NVarChar(100), firstName.trim());
        req.input("lastName", sql.NVarChar(100), lastName.trim());
    });

    return result.recordset || [];
}

/**
 * Create a new fully-registered volunteer account from Oversight Tools.
 *
 * - Sets registration_status = 'draft' (until they finish their profile),
 *   accountType = 'registered'
 * - Department membership in the current department; the default position
 *   comes from ensureDefaultPosition() (lib/positions.js)
 * - Password is long, random and never shown (3.23.0): the person sets their
 *   own through a set-password link
 * - Generates a UUID for registration_id
 *
 * @param {{
 *   firstName: string,
 *   lastName: string,
 *   suffix?: string|null,
 *   email: string,
 *   phone?: string|null,
 *   congregationId?: number|null,
 * }} data
 * @param {string} editedBy - Email or identifier of the admin performing the action.
 * @returns {Promise<number>} The new volunteer's `id`.
 */
export async function createVolunteerAccount(data, editedBy) {
    const {
        firstName,
        lastName,
        suffix,
        email,
        phone,
        // Congregation fields
        congAssigned, // 'yes' | 'no' | 'unknown'
        congregation, // congregation string when assigned
        congregationOtherCity,
        congregationOtherState,
        congregationOtherLang,
    } = data;

    const { hash, salt, iterations, algo } = hashPassword(makeUnusablePassword());

    // ── Resolve congregation value (mirrors updateUserCongregation logic) ──
    let congregationValue = null;
    let assignedToConv = false;

    if (congAssigned === "yes") {
        assignedToConv = true;
        congregationValue = congregation?.trim() || null;
    } else if (congAssigned === "no") {
        assignedToConv = false;
        const city = (congregationOtherCity || "").trim();
        const state = (congregationOtherState || "").trim();
        const lang = (congregationOtherLang || "").trim();
        if (city || state || lang) {
            const left = state ? `${city}, ${state}` : city;
            congregationValue = lang ? `${left} - ${lang}` : left;
        }
    }
    // congAssigned === 'unknown' → both remain null/false

    const tsql = `
        INSERT INTO dbo.volunteer_in (
            registration_id,
            firstName,
            lastName,
            suffix,
            email,
            phone,
            passwordHash,
            passwordSalt,
            passwordIter,
            passwordAlgo,
            registration_status,
            accountType,
            last_step,
            assignedToConv,
            congregation,
            edited_by,
            last_seen_version,
            last_updated
        )
        OUTPUT INSERTED.id
        VALUES (
            NEWID(),
            @firstName,
            @lastName,
            @suffix,
            @email,
            @phone,
            @passwordHash,
            @passwordSalt,
            @passwordIter,
            @passwordAlgo,
            'draft', -- until they finish their profile
            'registered', 
            'emailPass',
            @assignedToConv,
            @congregation,
            @editedBy,
            @newsVersion,
            SYSUTCDATETIME()
        );

        -- Department membership for the current department (Parking until a
        -- second department exists). Access comes from positions (phase 3d).
        INSERT INTO dbo.department_members (volunteer_id, department_id, active_current_year)
        SELECT v.id, CAST(SESSION_CONTEXT(N'department_id') AS INT), 0
        FROM dbo.volunteer_in v
        WHERE v.id = SCOPE_IDENTITY();
    `;

    const result = await exec(tsql, (req) => {
        req.input("firstName", sql.NVarChar(100), firstName.trim());
        req.input("lastName", sql.NVarChar(100), lastName.trim());
        req.input("suffix", sql.NVarChar(20), suffix?.trim() || null);
        req.input("email", sql.NVarChar(255), email.trim().toLowerCase());
        req.input("phone", sql.NVarChar(30), phone?.trim() || null);
        req.input("passwordHash", sql.VarBinary(64), hash);
        req.input("passwordSalt", sql.VarBinary(32), salt);
        req.input("passwordIter", sql.Int, iterations);
        req.input("passwordAlgo", sql.NVarChar(50), algo);
        req.input("assignedToConv", sql.Bit, assignedToConv ? 1 : 0);
        req.input("congregation", sql.NVarChar(255), congregationValue);
        req.input("editedBy", sql.NVarChar(100), editedBy || "admin");
        req.input("newsVersion", sql.NVarChar(20), WHATS_NEW[0].version);
    });

    const newId = result.recordset?.[0]?.id;
    if (!newId) throw new Error("INSERT did not return a new id.");
    return newId;
}

/**
 * Fetch all volunteers with incomplete (draft) registrations.
 * Used by the admin send-reset tool.
 *
 * Returns only non-archived drafts that have at least an email or phone
 * so there's actually somewhere to send the link.
 *
 * @returns {Promise<Array<{
 *   id: number,
 *   firstName: string|null,
 *   lastName: string|null,
 *   suffix: string|null,
 *   email: string|null,
 *   phone: string|null,
 *   last_step: string|null,
 *   accountType: string,
 *   last_updated: Date|null,
 *   pending_pass_reset: boolean
 * }>>}
 */
export async function getIncompleteDraftVolunteers() {
    const result = await exec(`
        SELECT
            id,
            firstName,
            lastName,
            suffix,
            email,
            phone,
            last_step,
            accountType,
            last_updated,
            pending_pass_reset,
            last_pass_reset_sent_at,
            last_resume_email_sent_at,
            last_resume_sms_sent_at
        FROM dbo.volunteer_in
        WHERE registration_status = 'draft'
          AND registration_status <> 'archived'
          AND (email IS NOT NULL OR phone IS NOT NULL)
        ORDER BY lastName, firstName;
    `);

    return result.recordset || [];
}

/**
 * Fetch all completed (registered) volunteers who can be sent a password reset.
 * Used by the admin send-reset tool's "Registered" tab.
 *
 * @returns {Promise<Array<{
 *   id: number,
 *   firstName: string|null,
 *   lastName: string|null,
 *   suffix: string|null,
 *   email: string|null,
 *   phone: string|null,
 *   last_reset_email_sent_at: Date|null,
 *   last_reset_sms_sent_at: Date|null,
 * }>>}
 */
export async function getRegisteredVolunteers() {
    const result = await exec(`
        SELECT
            id,
            firstName,
            lastName,
            suffix,
            email,
            phone,
            last_reset_email_sent_at,
            last_reset_sms_sent_at
        FROM dbo.volunteer_in
        WHERE registration_status = 'completed'
          AND (email IS NOT NULL OR phone IS NOT NULL)
        ORDER BY lastName, firstName;
    `);
    return result.recordset || [];
}

/**
 * Fetch volunteers to export to Decently for `year`. Every volunteer goes
 * through Decently again each year (the exported flag is reset when a new
 * convention year starts). A volunteer is included when their
 * registration is completed, they have not been exported this year, and
 * either:
 *   - their most recent reply to one of `year`'s recruitment campaigns is
 *     Yes or Maybe, or
 *   - they have no reply to one and joined during `year` (walk-up
 *     registration or entered by oversight) — registration_completed_at on
 *     or after the year's convention_years.started_at.
 * A No always excludes. Revoked invitations are ignored.
 * Columns match what Decently expects.
 *
 * @param {number} year - The active convention year.
 * @returns {Promise<Array<{
 *   id: number,
 *   firstName: string|null,
 *   lastName: string|null,
 *   suffix: string|null,
 *   email: string|null,
 *   phone: string|null,
 *   congregation: string|null,
 *   role: string|null,        position names in the department (3d-8c; the CSV column keeps its name)
 *   notes: string|null,
 * }>>}
 */
export async function getDecentlyExportRows(year) {
    const result = await exec(`
        SELECT
            v.id,
            v.firstName,
            v.lastName,
            v.suffix,
            v.email,
            v.phone,
            v.congregation,
            ${congregationHeldSql('v')} AS congregation_held,
            ps.position_names AS role,
            n.note AS notes
        FROM dbo.volunteer_in v
        JOIN dbo.department_members m
          ON m.volunteer_id = v.id AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
        LEFT JOIN dbo.volunteer_notes n
          ON n.volunteer_id = v.id AND n.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
        ${positionSummarySql("m")}
        OUTER APPLY (
            SELECT TOP (1) i.response
            FROM   dbo.invitations i
            JOIN   dbo.invitation_batches b ON b.id = i.batch_id
            WHERE  i.volunteer_id = v.id
              AND  b.year = @year
              AND  b.is_recruitment = 1
              AND  ISNULL(i.revoked, 0) = 0
              AND  i.responded_at IS NOT NULL
            ORDER  BY i.responded_at DESC, i.id DESC
        ) r
        WHERE v.registration_status = 'completed'
          AND m.decently_exported = 0
          AND ISNULL(m.disapproved_year, 0) <> @year
          AND (
                LOWER(LTRIM(RTRIM(r.response))) IN ('yes', 'maybe')
             OR (r.response IS NULL
                 AND v.registration_completed_at >= (
                     SELECT started_at FROM dbo.convention_years WHERE year = @year))
          )
        ORDER BY v.lastName, v.firstName;
    `, (req) => { req.input('year', sql.Int, year); });
    return result.recordset || [];
}

/**
 * How many campaigns in `year` are flagged as recruitment — used to give
 * the Decently export a useful message when it finds nobody.
 *
 * @param {number} year
 * @returns {Promise<number>}
 */
export async function countRecruitmentBatches(year) {
    const result = await exec(
        `SELECT COUNT(*) AS n FROM dbo.invitation_batches
         WHERE year = @year AND is_recruitment = 1 AND active = 1;`,
        (req) => { req.input('year', sql.Int, year); }
    );
    return result.recordset?.[0]?.n ?? 0;
}

/**
 * Mark a list of volunteer IDs as exported to Decently.
 *
 * @param {number[]} ids
 * @returns {Promise<void>}
 */
export async function markDecentlyExported(ids) {
    if (!ids || ids.length === 0) return;

    // Build a safe parameterised IN list
    const params = ids.map((_, i) => `@id${i}`).join(", ");
    const tsql = `
        UPDATE dbo.department_members
        SET decently_exported           = 1,
            decently_exported_time      = SYSUTCDATETIME()
        WHERE volunteer_id IN (${params})
          AND department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT);
    `;

    await exec(tsql, (req) => {
        ids.forEach((id, i) => req.input(`id${i}`, sql.Int, id));
    });
}

/**
 * Set the active_current_year flag for a volunteer.
 *
 * @param {number} targetId
 * @param {boolean} active - true = active, false = inactive
 * @param {string} editedBy
 * @returns {Promise<boolean>} true if a row was updated
 */
export async function setVolunteerActive(targetId, active, editedBy) {
    // Activating also clears a "not approved for parking" mark — the caller
    // (POST /edit-volunteer/active) asks for confirmation before doing so.
    const result = await exec(
        `
        -- Active and the disapproval mark live on the current department's
        -- membership; the volunteer row only gets the audit fields.
        UPDATE m
        SET m.active_current_year = @active,
            m.disapproved_year    = CASE WHEN @active = 1 THEN NULL ELSE m.disapproved_year END,
            m.disapproved_by      = CASE WHEN @active = 1 THEN NULL ELSE m.disapproved_by   END,
            m.disapproved_at      = CASE WHEN @active = 1 THEN NULL ELSE m.disapproved_at   END
        FROM dbo.department_members m
        JOIN dbo.volunteer_in v ON v.id = m.volunteer_id
        WHERE m.volunteer_id = @id
          AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
          AND v.registration_status <> 'archived';

        IF @@ROWCOUNT > 0
            UPDATE dbo.volunteer_in
            SET last_updated = SYSUTCDATETIME(),
                edited_by    = @editedBy
            WHERE id = @id;
    `,
        (req) => {
            req.input("id", sql.Int, targetId);
            req.input("active", sql.Bit, active ? 1 : 0);
            req.input("editedBy", sql.NVarChar(100), editedBy || "admin");
        },
    );

    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((sum, n) => sum + n, 0)
        : result.rowsAffected || 0;

    // When deactivating, purge all saved scheduler slot assignments so the
    // volunteer cannot silently re-appear in the grid if later reactivated
    // while their old slots were filled by someone else.
    if (!active && affected > 0) {
        await exec(
            `DELETE FROM dbo.shift_slot_assignments WHERE volunteer_id = @id;`,
            (req) => { req.input("id", sql.Int, targetId); },
        );
    }

    return affected > 0;
}
/**
 * Mark (or clear) a volunteer as "not approved for parking" for `year`.
 *
 * Parking's own decision, separate from Decently's approval: while it is
 * set for the active year the volunteer stays inactive — Decently imports
 * will not activate them, a Yes to recruitment will not activate them, and
 * the Decently export skips them. Marking also deactivates them now (and
 * clears their saved scheduler slots, as deactivating always does).
 * Clearing leaves them inactive; turn Active on separately if wanted.
 *
 * @param {number}  targetId
 * @param {number}  year        - Active convention year.
 * @param {boolean} disapproved - true = mark, false = clear.
 * @param {string}  editedBy
 * @returns {Promise<boolean>} true if a row was updated.
 */
export async function setVolunteerDisapproved(targetId, year, disapproved, editedBy) {
    const result = await exec(
        `
        -- The mark lives on the current department's membership ("not
        -- approved for parking" is parking's own decision). The volunteer
        -- row only gets the audit fields.
        UPDATE m
        SET m.disapproved_year    = CASE WHEN @disapproved = 1 THEN @year          ELSE NULL END,
            m.disapproved_by      = CASE WHEN @disapproved = 1 THEN @editedBy      ELSE NULL END,
            m.disapproved_at      = CASE WHEN @disapproved = 1 THEN SYSUTCDATETIME() ELSE NULL END,
            m.active_current_year = CASE WHEN @disapproved = 1 THEN 0 ELSE m.active_current_year END
        FROM dbo.department_members m
        JOIN dbo.volunteer_in v ON v.id = m.volunteer_id
        WHERE m.volunteer_id = @id
          AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
          AND v.registration_status <> 'archived';

        IF @@ROWCOUNT > 0
            UPDATE dbo.volunteer_in
            SET last_updated = SYSUTCDATETIME(),
                edited_by    = @editedBy
            WHERE id = @id;

        IF @disapproved = 1
            DELETE FROM dbo.shift_slot_assignments WHERE volunteer_id = @id;
    `,
        (req) => {
            req.input("id", sql.Int, targetId);
            req.input("year", sql.Int, year);
            req.input("disapproved", sql.Bit, disapproved ? 1 : 0);
            req.input("editedBy", sql.NVarChar(100), editedBy || "admin");
        },
    );
    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Soft-delete a volunteer by setting registration_status to 'deleted'.
 * Preserves the prior status in deleted_status for reinstatement.
 * No-ops if the volunteer is already deleted or archived.
 * Also revokes their magic sign-in links, so reinstating them doesn't
 * bring old QR codes back to life.
 *
 * @param {number} targetId
 * @param {string} deletedBy
 * @returns {Promise<boolean>} true if a row was updated.
 */
export async function softDeleteVolunteer(targetId, deletedBy) {
    const result = await exec(
        `UPDATE dbo.volunteer_in
     SET deleted_status       = registration_status,
         registration_status  = 'deleted',
         deleted_at           = SYSUTCDATETIME(),
         deleted_by           = @deletedBy,
         last_updated         = SYSUTCDATETIME(),
         edited_by            = @deletedBy
     WHERE id = @id
       AND registration_status NOT IN ('archived', 'deleted');

     IF @@ROWCOUNT > 0
         UPDATE dbo.magic_login_tokens
         SET revoked_at = SYSUTCDATETIME()
         WHERE volunteer_id = @id AND revoked_at IS NULL;

     -- Remove all scheduler slot assignments for this volunteer so
     -- their name does not persist on any published or printed schedule.
     DELETE FROM dbo.shift_slot_assignments
     WHERE volunteer_id = @id;`,
        (req) => {
            req.input('id', sql.Int, targetId);
            req.input('deletedBy', sql.NVarChar(100), deletedBy || 'admin');
        },
    );

    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Reinstate a soft-deleted volunteer by restoring their prior
 * registration_status from deleted_status.
 * Falls back to 'completed' if deleted_status is somehow null.
 * No-ops if the volunteer is not currently deleted.
 *
 * @param {number} targetId
 * @param {string} reinstatedBy
 * @returns {Promise<boolean>} true if a row was updated.
 */
export async function reinstateVolunteer(targetId, reinstatedBy) {
    const result = await exec(
        `UPDATE dbo.volunteer_in
     SET registration_status = COALESCE(deleted_status, 'completed'),
         deleted_status      = NULL,
         deleted_at          = NULL,
         deleted_by          = NULL,
         last_updated        = SYSUTCDATETIME(),
         edited_by           = @reinstatedBy
     WHERE id = @id
       AND registration_status = 'deleted';`,
        (req) => {
            req.input('id', sql.Int, targetId);
            req.input('reinstatedBy', sql.NVarChar(100), reinstatedBy || 'admin');
        },
    );

    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Fetch volunteers for Decently import matching, for the current department.
 *
 * By default only the department's own members are returned (a department
 * admin importing for their department). With `allPeople` (Volunteer
 * Services, phase 2d) everyone is returned, run in `all_volunteers` scope,
 * so a person who already serves elsewhere is matched instead of being
 * created again; `is_member` tells the caller whether they already belong
 * to this department and `other_departments` lists where else they serve.
 *
 * Recruitment replies and the disapproval mark are always this department's
 * (invitations and memberships are department rows).
 *
 * @param {{ allPeople?: boolean }} [options]
 * @returns {Promise<Array<{
 *   id: number,
 *   firstName: string|null,
 *   lastName: string|null,
 *   suffix: string|null,
 *   email: string|null,
 *   phone: string|null,
 *   is_member: boolean,
 *   active_current_year: boolean,
 *   decently_import: boolean,
 *   recruitment_reply: string|null,
 *   parking_disapproved: boolean,
 *   other_departments: string|null,
 * }>>}
 */
export async function getVolunteersForImportMatch(options = {}) {
    const allPeople = options.allPeople === true;
    const membershipJoin = allPeople ? "LEFT JOIN" : "JOIN";

    const run = () => exec(`
        DECLARE @dept INT = CAST(SESSION_CONTEXT(N'department_id') AS INT);
        DECLARE @activeYear INT = (SELECT year FROM dbo.convention_years WHERE status = 'active');

        SELECT
            v.id,
            v.firstName,
            v.lastName,
            v.suffix,
            v.email,
            v.phone,
            CAST(IIF(m.volunteer_id IS NULL, 0, 1) AS BIT) AS is_member,
            CAST(ISNULL(m.active_current_year, 0) AS BIT)  AS active_current_year,
            CAST(ISNULL(m.decently_import, 0) AS BIT)      AS decently_import,
            (
                SELECT TOP (1) LOWER(LTRIM(RTRIM(i.response)))
                FROM   dbo.invitations i
                JOIN   dbo.invitation_batches b ON b.id = i.batch_id
                WHERE  i.volunteer_id = v.id
                  AND  b.is_recruitment = 1
                  AND  b.year = @activeYear
                  AND  ISNULL(i.revoked, 0) = 0
                  AND  i.responded_at IS NOT NULL
                ORDER  BY i.responded_at DESC, i.id DESC
            ) AS recruitment_reply,
            CAST(IIF(m.disapproved_year = @activeYear, 1, 0) AS BIT) AS parking_disapproved,
            (
                SELECT STRING_AGG(d.name, ', ') WITHIN GROUP (ORDER BY d.id)
                FROM   dbo.department_members om
                JOIN   dbo.departments d ON d.id = om.department_id
                WHERE  om.volunteer_id = v.id
                  AND  om.department_id <> @dept
            ) AS other_departments
        FROM dbo.volunteer_in v
        ${membershipJoin} dbo.department_members m
          ON m.volunteer_id = v.id AND m.department_id = @dept
        WHERE v.registration_status IN ('completed', 'draft')
        ORDER BY v.lastName, v.firstName;
    `);

    const result = allPeople ? await withScope("all_volunteers", run) : await run();
    return result.recordset || [];
}

/**
 * Mark volunteers just created from a Decently import (people who joined
 * through Decently and had no record here) as approved and active.
 * They came FROM Decently, so they are also marked exported for the year —
 * the Decently export must not send them back. Their registration stays a
 * draft until they finish their profile from the welcome link; drafts can
 * already be scheduled.
 *
 * @param {number[]} ids
 * @param {string}   editedBy
 * @returns {Promise<number>} rows updated
 */
export async function markCreatedFromDecently(ids, editedBy) {
    if (!Array.isArray(ids) || ids.length === 0) return 0;
    const params = ids.map((_, i) => `@c${i}`).join(", ");
    const result = await exec(
        `
        DECLARE @changed TABLE (volunteer_id INT);

        UPDATE m
        SET m.active_current_year    = 1,
            m.decently_import        = 1,
            m.decently_imported_time = SYSUTCDATETIME(),
            m.decently_exported      = 1,
            m.decently_exported_time = COALESCE(m.decently_exported_time, SYSUTCDATETIME())
        OUTPUT inserted.volunteer_id INTO @changed
        FROM dbo.department_members m
        JOIN dbo.volunteer_in v ON v.id = m.volunteer_id
        WHERE m.volunteer_id IN (${params})
          AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
          AND v.registration_status <> 'archived';

        UPDATE dbo.volunteer_in
        SET last_updated = SYSUTCDATETIME(),
            edited_by    = @editedBy
        WHERE id IN (SELECT volunteer_id FROM @changed);

        SELECT COUNT(*) AS n FROM @changed;
    `,
        (req) => {
            ids.forEach((id, i) => req.input(`c${i}`, sql.Int, id));
            req.input("editedBy", sql.NVarChar(100), editedBy || "admin");
        },
    );
    return result.recordset?.[0]?.n ?? 0;
}

/**
 * Apply the results of a Decently import:
 *  - Mark matched volunteer IDs as active + imported.
 *  - Mark unmatched DB volunteer IDs as inactive.
 *
 * Both lists are processed in a single transaction via two parameterised
 * UPDATE statements. Either list may be empty.
 *
 * Maybes are held: a matched volunteer whose latest reply to one of the
 * active year's recruitment campaigns is Maybe is marked imported
 * (approved by Decently) but NOT activated, so they stay off scheduling
 * lists. They become active automatically if they later reply Yes (see
 * markInvitationResponded / setInvitationResponseById).
 *
 * @param {number[]} matchedIds   - IDs to mark imported (decently_import=1) and,
 *                                  unless held as a Maybe, active_current_year=1
 * @param {number[]} inactiveIds  - IDs to set active_current_year=0
 * @param {string}   editedBy
 * Volunteers marked "not approved for parking" for the active year are
 * marked imported but always stay inactive (heldDisapproved).
 *
 * Volunteers missing from the file (inactiveIds) — Decently dropped them —
 * are deactivated AND lose their Decently approval (decently_import = 0),
 * so a later Yes to recruitment cannot re-activate them.
 *
 * With options.allowJoin (Volunteer Services), matched people who are not
 * members of the current department are added to it first (`joined`).
 *
 * @param {{ allowJoin?: boolean }} [options]
 * @returns {Promise<{ activated: number, deactivated: number,
 *                     heldMaybe: number, heldDisapproved: number,
 *                     joined: number }>}
 */
export async function applyDecentlyImport(matchedIds, inactiveIds, editedBy, options = {}) {
    let activated = 0;
    let deactivated = 0;
    let heldMaybe = 0;
    let heldDisapproved = 0;
    let joined = 0;

    // Volunteer Services (phase 2d): approval for a department through
    // Decently is how a person joins it. Matched people who are not yet
    // members get a membership first (REGISTERED, inactive, not imported);
    // the update below then approves and activates them like everyone else.
    // Run in all_volunteers scope: people who serve only in other
    // departments are hidden from this department's scope.
    if (options.allowJoin === true && matchedIds.length > 0) {
        const params = matchedIds.map((_, i) => `@j${i}`).join(", ");
        const joinResult = await withScope("all_volunteers", () => exec(
            `
            DECLARE @dept INT = CAST(SESSION_CONTEXT(N'department_id') AS INT);

            INSERT INTO dbo.department_members (volunteer_id, department_id, active_current_year)
            SELECT v.id, @dept, 0
            FROM dbo.volunteer_in v
            WHERE v.id IN (${params})
              AND v.registration_status <> 'archived'
              AND NOT EXISTS (SELECT 1 FROM dbo.department_members x
                              WHERE x.volunteer_id = v.id AND x.department_id = @dept);

            SELECT @@ROWCOUNT AS n;
        `,
            (req) => {
                matchedIds.forEach((id, i) => req.input(`j${i}`, sql.Int, id));
            },
        ));
        joined = joinResult.recordset?.[0]?.n ?? 0;
    }

    if (matchedIds.length > 0) {
        const params = matchedIds.map((_, i) => `@m${i}`).join(", ");
        const result = await exec(
            `
            -- Read once: the OUTPUT clause below cannot contain a subquery.
            DECLARE @activeYear INT = (SELECT year FROM dbo.convention_years WHERE status = 'active');
            DECLARE @held TABLE (volunteer_id INT, held NVARCHAR(20));

            UPDATE m
            SET m.active_current_year    = CASE WHEN m.disapproved_year = @activeYear
                                                THEN 0
                                                WHEN r.reply = 'maybe'
                                                THEN m.active_current_year
                                                ELSE 1 END,
                m.decently_import        = 1,
                m.decently_imported_time = SYSUTCDATETIME()
            OUTPUT inserted.volunteer_id,
                   CASE WHEN inserted.disapproved_year = @activeYear THEN 'disapproved'
                        WHEN r.reply = 'maybe' AND inserted.active_current_year = 0 THEN 'maybe'
                        ELSE NULL END
            INTO @held
            FROM dbo.department_members m
            JOIN dbo.volunteer_in v ON v.id = m.volunteer_id
            OUTER APPLY (
                SELECT TOP (1) LOWER(LTRIM(RTRIM(i.response))) AS reply
                FROM   dbo.invitations i
                JOIN   dbo.invitation_batches b ON b.id = i.batch_id
                WHERE  i.volunteer_id = v.id
                  AND  b.is_recruitment = 1
                  AND  b.year = @activeYear
                  AND  ISNULL(i.revoked, 0) = 0
                  AND  i.responded_at IS NOT NULL
                ORDER  BY i.responded_at DESC, i.id DESC
            ) r
            WHERE v.id IN (${params})
              AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
              AND v.registration_status <> 'archived';

            UPDATE dbo.volunteer_in
            SET last_updated = SYSUTCDATETIME(),
                edited_by    = @editedBy
            WHERE id IN (SELECT volunteer_id FROM @held);

            SELECT held FROM @held;
        `,
            (req) => {
                matchedIds.forEach((id, i) => req.input(`m${i}`, sql.Int, id));
                req.input("editedBy", sql.NVarChar(100), editedBy || "admin");
            },
        );
        const rows = result.recordset || [];
        heldMaybe = rows.filter((r) => r.held === "maybe").length;
        heldDisapproved = rows.filter((r) => r.held === "disapproved").length;
        activated = rows.length - heldMaybe - heldDisapproved;
    }

    if (inactiveIds.length > 0) {
        const params = inactiveIds.map((_, i) => `@u${i}`).join(", ");
        const result = await exec(
            `
            DECLARE @dropped TABLE (volunteer_id INT);

            UPDATE m
            SET m.active_current_year = 0,
                m.decently_import     = 0
            OUTPUT inserted.volunteer_id INTO @dropped
            FROM dbo.department_members m
            JOIN dbo.volunteer_in v ON v.id = m.volunteer_id
            WHERE m.volunteer_id IN (${params})
              AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
              AND v.registration_status <> 'archived';

            UPDATE dbo.volunteer_in
            SET last_updated = SYSUTCDATETIME(),
                edited_by    = @editedBy
            WHERE id IN (SELECT volunteer_id FROM @dropped);

            SELECT COUNT(*) AS n FROM @dropped;
        `,
            (req) => {
                inactiveIds.forEach((id, i) => req.input(`u${i}`, sql.Int, id));
                req.input("editedBy", sql.NVarChar(100), editedBy || "admin");
            },
        );
        deactivated = result.recordset?.[0]?.n ?? 0;

        // Purge saved scheduler slot assignments for all newly deactivated
        // volunteers for the same reason as setVolunteerActive above.
        if (deactivated > 0) {
            const purgeParams = inactiveIds.map((_, i) => `@u${i}`).join(", ");
            await exec(
                `DELETE FROM dbo.shift_slot_assignments WHERE volunteer_id IN (${purgeParams});`,
                (req) => { inactiveIds.forEach((id, i) => req.input(`u${i}`, sql.Int, id)); },
            );
        }
    }

    return { activated, deactivated, heldMaybe, heldDisapproved, joined };
}
/**
 * Fetch all locations and tasks for a given year.
 *
 * @param {number} year
 * @returns {Promise<Array<{
 *   id: number,
 *   year: number,
 *   name: string,
 *   type: string,
 *   description: string|null,
 *   capacity: number|null,
 *   address: string|null,
 *   lat: number|null,
 *   lng: number|null,
 *   maps_url: string|null,
 *   active: boolean,
 *   created_at: Date,
 *   created_by: string|null,
 * }>>}
 */
export async function getLocationsTasks(year) {
    const result = await exec(
        `
        SELECT
            lt.id, lt.year, lt.name, lt.type, lt.description, lt.capacity,
            lt.address, lt.lat, lt.lng, lt.maps_url, lt.active,
            lt.created_at, lt.created_by,
            lt.classification_id,
            svl.display_name AS classification_name
        FROM dbo.locations_tasks lt
        LEFT JOIN dbo.system_variable_lists svl
            ON svl.id = lt.classification_id
        WHERE lt.year = @year
        ORDER BY lt.type DESC, lt.name ASC;
    `,
        (req) => {
            req.input("year", sql.Int, year);
        },
    );
    return result.recordset || [];
}

/**
 * Insert a new location or task.
 *
 * @param {{
 *   year: number,
 *   name: string,
 *   type: 'location'|'task',
 *   description?: string|null,
 *   capacity?: number|null,
 *   address?: string|null,
 *   lat?: number|null,
 *   lng?: number|null,
 *   maps_url?: string|null,
 * }} data
 * @param {string} createdBy
 * @returns {Promise<number>} new record id
 */
export async function createLocationTask(data, createdBy) {
    const result = await exec(
        `
        INSERT INTO dbo.locations_tasks
            (year, name, type, description, capacity, address, lat, lng, maps_url, created_by)
        OUTPUT INSERTED.id
        VALUES
            (@year, @name, @type, @description, @capacity, @address, @lat, @lng, @maps_url, @createdBy);
    `,
        (req) => {
            req.input("year", sql.Int, data.year);
            req.input("name", sql.NVarChar(100), data.name.trim());
            req.input("type", sql.NVarChar(20), data.type);
            req.input(
                "description",
                sql.NVarChar(500),
                data.description?.trim() || null,
            );
            req.input(
                "capacity",
                sql.Int,
                data.capacity != null ? Number(data.capacity) : null,
            );
            req.input("address", sql.NVarChar(255), data.address?.trim() || null);
            req.input(
                "lat",
                sql.Decimal(9, 6),
                data.lat != null ? Number(data.lat) : null,
            );
            req.input(
                "lng",
                sql.Decimal(9, 6),
                data.lng != null ? Number(data.lng) : null,
            );
            req.input("maps_url", sql.NVarChar(500), data.maps_url?.trim() || null);
            req.input("createdBy", sql.NVarChar(100), createdBy || null);
        },
    );
    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error("INSERT locations_tasks did not return id.");
    return id;
}

/**
 * Update an existing location or task.
 *
 * @param {number} id
 * @param {{
 *   name: string,
 *   type: 'location'|'task',
 *   description?: string|null,
 *   capacity?: number|null,
 *   address?: string|null,
 *   lat?: number|null,
 *   lng?: number|null,
 *   maps_url?: string|null,
 *   active: boolean,
 * }} data
 * @returns {Promise<boolean>} true if a row was updated
 */
export async function updateLocationTask(id, data) {
    const result = await exec(
        `
        UPDATE dbo.locations_tasks
        SET name        = @name,
            type        = @type,
            description = @description,
            capacity    = @capacity,
            address     = @address,
            lat         = @lat,
            lng         = @lng,
            maps_url    = @maps_url,
            active      = @active
        WHERE id = @id;
    `,
        (req) => {
            req.input("id", sql.Int, id);
            req.input("name", sql.NVarChar(100), data.name.trim());
            req.input("type", sql.NVarChar(20), data.type);
            req.input(
                "description",
                sql.NVarChar(500),
                data.description?.trim() || null,
            );
            req.input(
                "capacity",
                sql.Int,
                data.capacity != null ? Number(data.capacity) : null,
            );
            req.input("address", sql.NVarChar(255), data.address?.trim() || null);
            req.input(
                "lat",
                sql.Decimal(9, 6),
                data.lat != null ? Number(data.lat) : null,
            );
            req.input(
                "lng",
                sql.Decimal(9, 6),
                data.lng != null ? Number(data.lng) : null,
            );
            req.input("maps_url", sql.NVarChar(500), data.maps_url?.trim() || null);
            req.input("active", sql.Bit, data.active ? 1 : 0);
        },
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Toggle the active flag for a single location or task.
 *
 * @param {number} id
 * @param {boolean} active
 * @returns {Promise<boolean>}
 */
export async function setLocationTaskActive(id, active) {
    const result = await exec(
        `
        UPDATE dbo.locations_tasks
        SET active = @active
        WHERE id = @id;
    `,
        (req) => {
            req.input("id", sql.Int, id);
            req.input("active", sql.Bit, active ? 1 : 0);
        },
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

// ============================================================
// Event Types
// ============================================================
// Scheduler Categories
// ============================================================

/**
 * Fetch all scheduler categories (the department's crews) ordered by
 * sort_order. `short_label` (3.3.0) is the abbreviation set on crew setup,
 * null when none is set — use crewShortLabel() to display one. `icon`
 * (3.7.0) is a Font Awesome solid icon name such as 'fa-sign-hanging', or
 * null.
 *
 * Reminder settings (3.10.0, crew_shift_texts.sql): `sms_meetup` (meet-up
 * point in the 15-minute and end texts), `end_reminder_on` /
 * `end_reminder_minutes` (end-of-shift text) and `sms_neighbour_contacts`
 * (who you relieve / who relieves you in those texts). 3.11.0:
 * `page_neighbour_contacts` (with / before / after you on the schedules,
 * schedule_neighbour_contacts.sql). 3.12.0: `long_stretch_hours` (the
 * Scheduler's long-stretch limit; 0 = no limit, back_to_back_shifts.sql).
 *
 * @returns {Promise<Array<{id:number, dept_key:string, name:string,
 *   short_label:string|null, color:string|null, icon:string|null,
 *   is_sensitive:boolean, active:boolean, sort_order:number,
 *   sms_meetup:boolean, end_reminder_on:boolean, end_reminder_minutes:number,
 *   sms_neighbour_contacts:boolean, page_neighbour_contacts:boolean,
 *   long_stretch_hours:number, created_at:Date}>>}
 */
export async function getSchedulerCategories() {
    const result = await exec(`
        SELECT id, dept_key, name, short_label, color, icon, is_sensitive, active, sort_order,
               sms_meetup, end_reminder_on, end_reminder_minutes, sms_neighbour_contacts,
               page_neighbour_contacts, long_stretch_hours, created_at
        FROM dbo.scheduler_categories
        ORDER BY sort_order, name;
    `);
    return result.recordset || [];
}

/**
 * A crew's abbreviation (3.3.0): its short_label, or the first four letters
 * of its name when none is set.
 *
 * @param {{ name?: string|null, short_label?: string|null }} crew
 * @returns {string}
 */
export function crewShortLabel(crew) {
    const label = String(crew?.short_label || '').trim();
    return label || String(crew?.name || '').trim().slice(0, 4);
}

/**
 * A crew or department icon as stored (3.7.0): a Font Awesome solid icon
 * name such as 'fa-sign-hanging' (the page adds 'fa-solid'), or null for
 * no icon. Anything that is not an icon name is dropped, so a stored value
 * can always go straight into a class attribute.
 *
 * @param {unknown} icon
 * @returns {string|null}
 */
export function normalizeIconName(icon) {
    const name = String(icon ?? '').trim().toLowerCase();
    return /^fa-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) && name.length <= 60 ? name : null;
}

/**
 * The department's active crews in display order (3.3.0) — what every page
 * that lists crews (Crew Matrix, Edit Volunteer, Scheduler, Campaign
 * Center, Shift Alerts, Conflict Grid) draws from instead of a fixed list.
 *
 * `longStretchHours` (3.12.0) is the crew's long-stretch limit in hours
 * (0 = no limit).
 *
 * @returns {Promise<Array<{ id: number, key: string, name: string,
 *   shortLabel: string, color: string|null, icon: string|null,
 *   longStretchHours: number }>>}
 */
export async function getActiveCrews() {
    const categories = await getSchedulerCategories();
    return categories
        .filter((c) => c.active)
        .map((c) => ({
            id: c.id,
            key: c.dept_key,
            name: c.name,
            shortLabel: crewShortLabel(c),
            color: c.color || null,
            icon: normalizeIconName(c.icon),
            longStretchHours: isValidLongStretchHours(c.long_stretch_hours)
                ? c.long_stretch_hours
                : LONG_STRETCH_DEFAULT_HOURS,
        }));
}

/**
 * Create a scheduler category (crew). Since 2026-12-04 a new crew gets no
 * roles: the app sets no roles at any level, and each department sets up
 * its own on Department Settings → Roles (department-wide, or per crew).
 * (3.4.0–3.16.1 copied the first crew's roles, or seeded Lead / Assistant /
 * Volunteer.)
 *
 * @param {{dept_key:string, name:string, short_label?:string|null,
 *   color?:string|null, icon?:string|null, is_sensitive?:boolean,
 *   sort_order?:number}} data
 * @returns {Promise<number>} new id
 */
export async function createSchedulerCategory(data) {
    const result = await exec(
        `
        SET XACT_ABORT ON;
        BEGIN TRANSACTION;

        DECLARE @ins TABLE (id INT, department_id INT);
        INSERT INTO dbo.scheduler_categories (dept_key, name, short_label, color, icon, is_sensitive, sort_order)
        OUTPUT INSERTED.id, INSERTED.department_id INTO @ins
        VALUES (@deptKey, @name, @shortLabel, @color, @icon, @isSensitive, @sortOrder);

        DECLARE @newId INT, @deptId INT;
        SELECT TOP 1 @newId = id, @deptId = department_id FROM @ins;

        COMMIT TRANSACTION;
        SELECT @newId AS id;
        `,
        (req) => {
            req.input('deptKey', sql.NVarChar(50), data.dept_key.trim());
            req.input('name', sql.NVarChar(100), data.name.trim());
            req.input('shortLabel', sql.NVarChar(12), String(data.short_label || '').trim().slice(0, 12) || null);
            req.input('color', sql.NVarChar(7), data.color?.trim() || null);
            req.input('icon', sql.NVarChar(60), normalizeIconName(data.icon));
            req.input('isSensitive', sql.Bit, data.is_sensitive ? 1 : 0);
            req.input('sortOrder', sql.Int, data.sort_order ?? 0);
        },
    );
    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error('INSERT scheduler_categories did not return id.');
    return id;
}

/**
 * Update a scheduler category's display properties.
 * Does not touch is_sensitive — use toggleSchedulerCategorySensitivity() for that.
 *
 * The reminder settings (3.10.0) are saved only when `reminders` is given;
 * end_reminder_minutes must be 1–60 (the route checks it).
 *
 * @param {number} id
 * @param {{name:string, short_label?:string|null, color?:string|null,
 *   icon?:string|null, active:boolean, sort_order?:number,
 *   reminders?: { sms_meetup: boolean, end_reminder_on: boolean,
 *                 end_reminder_minutes: number, sms_neighbour_contacts: boolean,
 *                 page_neighbour_contacts?: boolean },
 *   scheduling?: { long_stretch_hours: number }}} data
 *        page_neighbour_contacts (3.11.0) is saved when given;
 *        scheduling.long_stretch_hours (3.12.0, 0-24, the route checks it)
 *        when `scheduling` is given.
 * @returns {Promise<boolean>}
 */
export async function updateSchedulerCategory(id, data) {
    const r = data.reminders || null;
    const sch = data.scheduling || null;
    const result = await exec(
        `
        UPDATE dbo.scheduler_categories
        SET name        = @name,
            short_label = @shortLabel,
            color       = @color,
            icon        = @icon,
            active      = @active,
            sort_order  = @sortOrder${r ? `,
            sms_meetup             = @smsMeetup,
            end_reminder_on        = @endOn,
            end_reminder_minutes   = @endMinutes,
            sms_neighbour_contacts = @neighbours${typeof r.page_neighbour_contacts === 'boolean' ? `,
            page_neighbour_contacts = @pageNeighbours` : ''}` : ''}${sch ? `,
            long_stretch_hours     = @longStretch` : ''}
        WHERE id = @id;
        `,
        (req) => {
            if (r) {
                req.input('smsMeetup', sql.Bit, r.sms_meetup ? 1 : 0);
                req.input('endOn', sql.Bit, r.end_reminder_on ? 1 : 0);
                req.input('endMinutes', sql.Int, r.end_reminder_minutes);
                req.input('neighbours', sql.Bit, r.sms_neighbour_contacts ? 1 : 0);
                if (typeof r.page_neighbour_contacts === 'boolean')
                    req.input('pageNeighbours', sql.Bit, r.page_neighbour_contacts ? 1 : 0);
            }
            if (sch) req.input('longStretch', sql.Int, sch.long_stretch_hours);
            req.input('id', sql.Int, id);
            req.input('name', sql.NVarChar(100), data.name.trim());
            req.input('shortLabel', sql.NVarChar(12), String(data.short_label || '').trim().slice(0, 12) || null);
            req.input('color', sql.NVarChar(7), data.color?.trim() || null);
            req.input('icon', sql.NVarChar(60), normalizeIconName(data.icon));
            req.input('active', sql.Bit, data.active ? 1 : 0);
            req.input('sortOrder', sql.Int, data.sort_order ?? 0);
        },
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Toggle the is_sensitive flag on a scheduler category.
 * Meant to limit its shifts to people with crews.viewRestricted or a
 * scheduler_category_access grant. Not applied yet: no page filters on it
 * (parked until sub-departments; see the phase 3d plan's TODOs).
 *
 * @param {number} id
 * @param {boolean} isSensitive
 * @returns {Promise<boolean>}
 */
export async function toggleSchedulerCategorySensitivity(id, isSensitive) {
    const result = await exec(
        `
        UPDATE dbo.scheduler_categories
        SET is_sensitive = @isSensitive
        WHERE id = @id;
        `,
        (req) => {
            req.input('id', sql.Int, id);
            req.input('isSensitive', sql.Bit, isSensitive ? 1 : 0);
        },
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Fetch the category_id values a volunteer is explicitly granted access to.
 * Called at login and stored in req.session.sensitiveCategories.
 * OVERSEER+ callers skip this and use null as a sentinel for "all access."
 *
 * @param {number} volunteerId
 * @returns {Promise<number[]>}
 */
export async function getSchedulerCategoryAccessForVolunteer(volunteerId) {
    const result = await exec(
        `
        SELECT category_id
        FROM dbo.scheduler_category_access
        WHERE volunteer_id = @volunteerId;
        `,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
        },
    );
    return (result.recordset || []).map((r) => r.category_id);
}

/**
 * @typedef {object} DepartmentMembership
 * @property {number}      departmentId
 * @property {string}      departmentName
 * @property {string}      departmentSlug
 * @property {boolean}     activeCurrentYear
 */

/**
 * Load a volunteer's department memberships (active departments only) plus
 * the person-level fields login needs. Called by _establishSession() in
 * routes/accountRoutes.js (multi-department phase 2b-2).
 *
 * @param {number} volunteerId
 * @returns {Promise<{
 *   isConventionAdmin: boolean,
 *   lastDepartmentId: number|null,
 *   memberships: DepartmentMembership[],
 * }>}  isConventionAdmin false and no memberships when the volunteer doesn't exist.
 */
export async function getDepartmentMemberships(volunteerId) {
    const result = await exec(
        `
        SELECT v.is_convention_admin,
               v.last_department_id,
               m.department_id,
               d.name AS department_name,
               d.slug AS department_slug,
               m.active_current_year
        FROM dbo.volunteer_in v
        LEFT JOIN dbo.department_members m ON m.volunteer_id = v.id
        LEFT JOIN dbo.departments d ON d.id = m.department_id
        WHERE v.id = @volunteerId
          AND (m.department_id IS NULL OR d.active = 1)
        ORDER BY m.department_id;
        `,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
        },
    );

    const rows = result.recordset || [];
    return {
        isConventionAdmin: rows[0]?.is_convention_admin === true,
        lastDepartmentId: rows[0]?.last_department_id ?? null,
        memberships: rows
            .filter((r) => r.department_id != null)
            .map((r) => ({
                departmentId: r.department_id,
                departmentName: r.department_name,
                departmentSlug: r.department_slug,
                activeCurrentYear: r.active_current_year === true,
            })),
    };
}

/**
 * Every active department, for the convention-admin department switcher.
 * `departments` has no row-level security, so this works in any scope.
 *
 * @returns {Promise<Array<{ id: number, name: string, slug: string }>>}
 */
export async function getActiveDepartments() {
    const result = await exec(
        `SELECT id, name, slug
         FROM dbo.departments
         WHERE active = 1
         ORDER BY id;`,
    );
    return result.recordset || [];
}

/** How long a department's name, description and icon are kept in memory (3.7.0 / 3.8.0). */
const DEPARTMENT_DISPLAY_TTL_MS = 5 * 60 * 1000;

/** After a failed read, how long to wait before trying again (3.8.0). */
const DEPARTMENT_DISPLAY_RETRY_MS = 60 * 1000;

/**
 * @typedef {{ name: string, description: string|null, icon: string|null }} DepartmentDisplay
 */

/**
 * Departments read so far, keyed 'dbo:<id>' / 'demo:<id>' (the demo schema
 * has its own departments). `display` is null when the department was not
 * found or the read failed.
 * @type {Map<string, { display: DepartmentDisplay|null, at: number, ttl: number }>}
 */
const _departmentDisplayCache = new Map();

/**
 * The cache key for a department in the current request's schema.
 *
 * @param {number} departmentId
 * @returns {string}
 */
function _departmentDisplayKey(departmentId) {
    return `${getRequestContext()?.isDemo ? 'demo' : 'dbo'}:${departmentId}`;
}

/**
 * A department's name, description and icon (3.8.0): what the site header
 * and the department switcher show on every signed-in page, so it is kept
 * in memory for five minutes (updateDepartmentBasics() and
 * setDepartmentIcon() refresh it at once). `departments` has no row-level
 * security, so this works in any scope.
 *
 * Never throws: a failed read (the database is down, or a migration has
 * not run) is logged once and remembered for a minute, and the caller gets
 * null — the header then falls back to the session's name and the car.
 *
 * @param {number} departmentId
 * @returns {Promise<DepartmentDisplay|null>}
 */
export async function getDepartmentDisplay(departmentId) {
    const id = Number(departmentId);
    if (!Number.isInteger(id) || id <= 0) return null;
    const key = _departmentDisplayKey(id);
    const cached = _departmentDisplayCache.get(key);
    if (cached && Date.now() - cached.at < cached.ttl) return cached.display;

    try {
        const result = await exec(
            `SELECT name, description, icon FROM dbo.departments WHERE id = @id;`,
            (req) => { req.input('id', sql.Int, id); },
        );
        const r = result.recordset?.[0];
        const display = r
            ? { name: r.name, description: r.description || null, icon: normalizeIconName(r.icon) }
            : null;
        _departmentDisplayCache.set(key, { display, at: Date.now(), ttl: DEPARTMENT_DISPLAY_TTL_MS });
        return display;
    } catch (err) {
        logError(`Department ${id} read failed (retrying in a minute): ${err.message}`);
        _departmentDisplayCache.set(key, { display: null, at: Date.now(), ttl: DEPARTMENT_DISPLAY_RETRY_MS });
        return null;
    }
}

/**
 * Forget a department's cached name, description and icon, so the next
 * read gets the saved values.
 *
 * @param {number} departmentId
 */
function _forgetDepartmentDisplay(departmentId) {
    _departmentDisplayCache.delete(_departmentDisplayKey(Number(departmentId)));
}

/**
 * A department's icon (3.7.0, TODO #24): a Font Awesome solid icon name
 * such as 'fa-car-side', or null when none is set (or the read failed).
 *
 * @param {number} departmentId
 * @returns {Promise<string|null>}
 */
export async function getDepartmentIcon(departmentId) {
    return (await getDepartmentDisplay(departmentId))?.icon ?? null;
}

/**
 * Set a department's icon (3.7.0). Pass null (or anything that is not an
 * icon name) for no icon.
 *
 * @param {number} departmentId
 * @param {string|null} icon  e.g. 'fa-car-side'
 * @returns {Promise<boolean>} false when there is no such department
 */
export async function setDepartmentIcon(departmentId, icon) {
    const id = Number(departmentId);
    const name = normalizeIconName(icon);
    const result = await exec(
        `UPDATE dbo.departments SET icon = @icon WHERE id = @id;`,
        (req) => {
            req.input('id', sql.Int, id);
            req.input('icon', sql.NVarChar(60), name);
        },
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    _forgetDepartmentDisplay(id);
    return affected > 0;
}

/**
 * Default for departments.t15_combine_minutes (3.9.0): a volunteer whose
 * crew shifts start within this many minutes of each other gets one
 * 15-minute reminder listing them all.
 * @type {number}
 */
export const T15_COMBINE_DEFAULT_MINUTES = 30;

/**
 * Largest departments.t15_combine_minutes the app accepts (3.9.0); the
 * column's check constraint has the same limit.
 * @type {number}
 */
export const T15_COMBINE_MAX_MINUTES = 60;

/**
 * Whether a value is an allowed departments.t15_combine_minutes: a whole
 * number from 0 to T15_COMBINE_MAX_MINUTES.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidT15CombineMinutes(value) {
    return Number.isInteger(value) && value >= 0 && value <= T15_COMBINE_MAX_MINUTES;
}

/**
 * A department's "combine 15-minute reminders" window in minutes (3.9.0,
 * Department Settings; read by lib/alertScheduler.js). `departments` has no
 * row-level security, so this works in any scope.
 *
 * Never throws: a failed read (the database is down, or
 * t15_combine_minutes.sql has not run) is logged and the caller gets
 * T15_COMBINE_DEFAULT_MINUTES, so reminders keep going out.
 *
 * @param {number} departmentId
 * @returns {Promise<number>} 0 to T15_COMBINE_MAX_MINUTES
 */
export async function getT15CombineMinutes(departmentId) {
    const id = Number(departmentId);
    if (!Number.isInteger(id) || id <= 0) return T15_COMBINE_DEFAULT_MINUTES;
    try {
        const result = await exec(
            `SELECT t15_combine_minutes FROM dbo.departments WHERE id = @id;`,
            (req) => { req.input('id', sql.Int, id); },
        );
        const value = result.recordset?.[0]?.t15_combine_minutes;
        return isValidT15CombineMinutes(value) ? value : T15_COMBINE_DEFAULT_MINUTES;
    } catch (err) {
        logError(`Department ${id} t15_combine_minutes read failed (using ${T15_COMBINE_DEFAULT_MINUTES}): ${err.message}`);
        return T15_COMBINE_DEFAULT_MINUTES;
    }
}

/**
 * Default for departments.back_to_back_gap_minutes (3.12.0): two of a
 * person's shifts on one day are back-to-back when the second starts this
 * many minutes or less after the first ends.
 * @type {number}
 */
export const BACK_TO_BACK_DEFAULT_GAP_MINUTES = BACK_TO_BACK_DEFAULT_GAP;

/**
 * Largest departments.back_to_back_gap_minutes the app accepts (3.12.0);
 * the column's check constraint has the same limit.
 * @type {number}
 */
export const BACK_TO_BACK_MAX_GAP_MINUTES = 60;

/**
 * Whether a value is an allowed departments.back_to_back_gap_minutes: a
 * whole number from 0 to BACK_TO_BACK_MAX_GAP_MINUTES.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidBackToBackGapMinutes(value) {
    return isValidGapMinutes(value);
}

/**
 * A department's back-to-back gap in minutes (3.12.0, Department Settings;
 * read by the Scheduler page). `departments` has no row-level security, so
 * this works in any scope.
 *
 * Never throws: a failed read (the database is down, or
 * back_to_back_shifts.sql has not run) is logged and the caller gets
 * BACK_TO_BACK_DEFAULT_GAP_MINUTES.
 *
 * @param {number} departmentId
 * @returns {Promise<number>} 0 to BACK_TO_BACK_MAX_GAP_MINUTES
 */
export async function getBackToBackGapMinutes(departmentId) {
    const id = Number(departmentId);
    if (!Number.isInteger(id) || id <= 0) return BACK_TO_BACK_DEFAULT_GAP_MINUTES;
    try {
        const result = await exec(
            `SELECT back_to_back_gap_minutes FROM dbo.departments WHERE id = @id;`,
            (req) => { req.input('id', sql.Int, id); },
        );
        const value = result.recordset?.[0]?.back_to_back_gap_minutes;
        return isValidGapMinutes(value) ? value : BACK_TO_BACK_DEFAULT_GAP_MINUTES;
    } catch (err) {
        logError(`Department ${id} back_to_back_gap_minutes read failed (using ${BACK_TO_BACK_DEFAULT_GAP_MINUTES}): ${err.message}`);
        return BACK_TO_BACK_DEFAULT_GAP_MINUTES;
    }
}

/**
 * Save a department's name, description and icon (3.8.0, Department
 * Settings), its "combine 15-minute reminders" window (3.9.0) and its
 * back-to-back gap (3.12.0) when given. The name is trimmed and must not be empty or used by another
 * department (THROW 50430 → the route answers 409).
 *
 * @param {number} departmentId
 * @param {{ name: string, description?: string|null, icon?: string|null,
 *           t15CombineMinutes?: number, backToBackGapMinutes?: number }} data
 *        t15CombineMinutes: 0 to T15_COMBINE_MAX_MINUTES;
 *        backToBackGapMinutes: 0 to BACK_TO_BACK_MAX_GAP_MINUTES (the route
 *        checks both); each left unchanged when undefined.
 * @returns {Promise<boolean>} false when there is no such department
 */
export async function updateDepartmentBasics(departmentId, data) {
    const id = Number(departmentId);
    const setCombine = data.t15CombineMinutes !== undefined;
    const setGap = data.backToBackGapMinutes !== undefined;
    const result = await exec(
        `IF EXISTS (SELECT 1 FROM dbo.departments WHERE name = @name AND id <> @id)
             THROW 50430, 'Another department already has that name.', 1;
         UPDATE dbo.departments
         SET    name = @name, description = @description, icon = @icon${setCombine ? `,
                t15_combine_minutes = @t15Combine` : ''}${setGap ? `,
                back_to_back_gap_minutes = @b2bGap` : ''}
         WHERE  id = @id;`,
        (req) => {
            req.input('id', sql.Int, id);
            req.input('name', sql.NVarChar(100), String(data.name || '').trim());
            req.input('description', sql.NVarChar(255), String(data.description || '').trim().slice(0, 255) || null);
            req.input('icon', sql.NVarChar(60), normalizeIconName(data.icon));
            if (setCombine) req.input('t15Combine', sql.Int, data.t15CombineMinutes);
            if (setGap) req.input('b2bGap', sql.Int, data.backToBackGapMinutes);
        },
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    _forgetDepartmentDisplay(id);
    return affected > 0;
}

/**
 * Save a department's Scheduling settings (3.12.1, Department Settings →
 * Messaging → Scheduling): the "combine 15-minute reminders" window, the
 * back-to-back gap and (3.14.0) whether scheduling needs a full account.
 * The route checks the minutes (0 to their maximums).
 *
 * @param {number} departmentId
 * @param {{ t15CombineMinutes: number, backToBackGapMinutes: number,
 *           scheduleRequiresAccount?: boolean }} data
 *        scheduleRequiresAccount: left unchanged when not a boolean.
 * @returns {Promise<boolean>} false when there is no such department
 */
export async function updateDepartmentScheduling(departmentId, data) {
    const setAccount = typeof data.scheduleRequiresAccount === 'boolean';
    const result = await exec(
        `UPDATE dbo.departments
         SET    t15_combine_minutes = @t15Combine,
                back_to_back_gap_minutes = @b2bGap${setAccount ? `,
                schedule_requires_account = @needsAccount` : ''}
         WHERE  id = @id;`,
        (req) => {
            req.input('id', sql.Int, Number(departmentId));
            req.input('t15Combine', sql.Int, data.t15CombineMinutes);
            req.input('b2bGap', sql.Int, data.backToBackGapMinutes);
            if (setAccount) req.input('needsAccount', sql.Bit, data.scheduleRequiresAccount ? 1 : 0);
        },
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

// ============================================================
// ACCOUNTS (3.14.0, TODO #9 + #10)
// Convention settings (basic accounts on or off), the department's
// "scheduling needs a full account" switch, the people still to upgrade,
// and the once-a-year phone-sharing consent message.
// A "full account" is one with a password (volunteer_in.passwordHash).
// ============================================================

/** Convention setting keys and their built-in values (used when no row exists). */
export const CONVENTION_SETTING_DEFAULTS = Object.freeze({
    'accounts.basic_enabled': '0',
    'recruits.first_year': '2027',
    // 3.27.0: '1' while this year's congregation list is waited for.
    'congregations.list_pending': '0',
});

/** How long a convention setting is cached, in milliseconds. */
const CONVENTION_SETTING_TTL_MS = 30 * 1000;

/** @type {Map<string, { value: string, at: number }>} "demo|key" → cached value */
const _conventionSettingCache = new Map();

/**
 * Cache key for a convention setting: the demo site keeps its own values.
 *
 * @param {string} key
 * @returns {string}
 */
function _conventionSettingCacheKey(key) {
    return `${getRequestContext()?.isDemo ? 'demo' : 'live'}|${key}`;
}

/**
 * One convention setting (dbo.convention_settings), cached for 30 seconds.
 * The table is convention-wide (no department), so this works in any scope.
 *
 * Never throws: a failed read (the database is down, or account_switches.sql
 * has not run) is logged and the caller gets the built-in value.
 *
 * @param {keyof typeof CONVENTION_SETTING_DEFAULTS} key
 * @returns {Promise<string>}
 */
export async function getConventionSetting(key) {
    const fallback = CONVENTION_SETTING_DEFAULTS[key] ?? '';
    const cacheKey = _conventionSettingCacheKey(key);
    const hit = _conventionSettingCache.get(cacheKey);
    if (hit && Date.now() - hit.at < CONVENTION_SETTING_TTL_MS) return hit.value;
    try {
        const result = await exec(
            `SELECT setting_value FROM dbo.convention_settings WHERE setting_key = @key;`,
            (req) => { req.input('key', sql.NVarChar(100), key); },
        );
        const value = result.recordset?.[0]?.setting_value ?? fallback;
        _conventionSettingCache.set(cacheKey, { value, at: Date.now() });
        return value;
    } catch (err) {
        logError(`Convention setting ${key} read failed (using "${fallback}"): ${err.message}`);
        return fallback;
    }
}

/**
 * Forget a setting's cached value, after changing it in a transaction.
 *
 * @param {keyof typeof CONVENTION_SETTING_DEFAULTS} key
 * @returns {void}
 */
export function forgetConventionSetting(key) {
    _conventionSettingCache.delete(_conventionSettingCacheKey(key));
}

/**
 * Save one convention setting and forget its cached value.
 *
 * @param {keyof typeof CONVENTION_SETTING_DEFAULTS} key
 * @param {string} value
 * @param {number|null} updatedBy  volunteer_in.id of the person saving
 * @returns {Promise<void>}
 */
export async function setConventionSetting(key, value, updatedBy) {
    await exec(
        `MERGE dbo.convention_settings AS t
         USING (SELECT @key AS setting_key) AS s ON t.setting_key = s.setting_key
         WHEN MATCHED THEN
             UPDATE SET setting_value = @value, updated_at = SYSUTCDATETIME(), updated_by = @by
         WHEN NOT MATCHED THEN
             INSERT (setting_key, setting_value, updated_by) VALUES (@key, @value, @by);`,
        (req) => {
            req.input('key', sql.NVarChar(100), key);
            req.input('value', sql.NVarChar(400), String(value));
            req.input('by', sql.Int, Number.isInteger(updatedBy) ? updatedBy : null);
        },
    );
    _conventionSettingCache.delete(_conventionSettingCacheKey(key));
}

/**
 * Whether basic accounts (no password: the Standard card on Create Profile)
 * may still be made (System Variables → Accounts). Off from 3.14.0: new
 * sign-ups make a password, and a basic-account person answering Yes or
 * Maybe to an invitation is asked to finish their account.
 *
 * @returns {Promise<boolean>}
 */
export async function isBasicAccountsEnabled() {
    return (await getConventionSetting('accounts.basic_enabled')) === '1';
}

/**
 * Whether a department's Scheduler needs a full account (a password) to
 * place someone (3.14.0, Department Settings → Messaging → Scheduling).
 * `departments` has no row-level security, so this works in any scope.
 *
 * Never throws: a failed read is logged and the caller gets false.
 *
 * @param {number} departmentId
 * @returns {Promise<boolean>}
 */
export async function getScheduleRequiresAccount(departmentId) {
    const id = Number(departmentId);
    if (!Number.isInteger(id) || id <= 0) return false;
    try {
        const result = await exec(
            `SELECT schedule_requires_account FROM dbo.departments WHERE id = @id;`,
            (req) => { req.input('id', sql.Int, id); },
        );
        return !!result.recordset?.[0]?.schedule_requires_account;
    } catch (err) {
        logError(`Department ${id} schedule_requires_account read failed (using off): ${err.message}`);
        return false;
    }
}

/**
 * People in the current department who still have no full account and
 * are needed this year (3.14.0, the home page's "Accounts to upgrade" card):
 * active this year, or they answered Yes or Maybe to one of this year's
 * recruitment invitations. Row-level security keeps it to the department.
 *
 * @param {number} year  The active convention year.
 * @returns {Promise<Array<{
 *   id: number, firstName: string, lastName: string, suffix: string|null,
 *   email: string|null, phone: string|null, canText: boolean,
 *   active: boolean, answer: 'yes'|'maybe'|null,
 *   lastSentAt: Date|null,
 * }>>}  lastSentAt: when a finish-your-account or reset link last went out.
 */
export async function getAccountsToUpgrade(year) {
    const result = await exec(
        `SELECT v.id, v.firstName, v.lastName, v.suffix, v.email, v.phone,
                v.smsCapable, v.sms_opted_in, v.sms_opted_out,
                m.active_current_year, v.last_pass_reset_sent_at,
                ans.response
         FROM dbo.volunteer_in v
         JOIN dbo.department_members m
           ON m.volunteer_id = v.id AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
         OUTER APPLY (
             SELECT TOP 1 i.response
             FROM dbo.invitations i
             JOIN dbo.invitation_batches b ON b.id = i.batch_id
             WHERE i.volunteer_id = v.id
               AND b.year = @year
               AND b.is_recruitment = 1
               AND ISNULL(i.revoked, 0) = 0
               AND i.response IN (N'yes', N'maybe')
             ORDER BY i.responded_at DESC, i.id DESC
         ) ans
         WHERE v.passwordHash IS NULL
           AND v.registration_status NOT IN ('draft', 'archived', 'deleted')
           AND (m.active_current_year = 1 OR ans.response IS NOT NULL)
         ORDER BY v.lastName, v.firstName;`,
        (req) => { req.input('year', sql.Int, year); },
    );
    return (result.recordset || []).map((r) => ({
        id: r.id,
        firstName: r.firstName || '',
        lastName: r.lastName || '',
        suffix: r.suffix || null,
        email: r.email || null,
        phone: r.phone || null,
        canText: Boolean(r.phone) && r.smsCapable !== false && !!r.sms_opted_in && !r.sms_opted_out,
        active: !!r.active_current_year,
        answer: r.response === 'yes' || r.response === 'maybe' ? r.response : null,
        lastSentAt: r.last_pass_reset_sent_at ?? null,
    }));
}

/**
 * The volunteer id of a registration (volunteer_in.registration_id), or
 * null when there is none.
 *
 * @param {string} registrationId
 * @returns {Promise<number|null>}
 */
export async function getVolunteerIdByRegistrationId(registrationId) {
    if (!registrationId) return null;
    const result = await exec(
        `SELECT TOP 1 id FROM dbo.volunteer_in WHERE registration_id = @registrationId;`,
        (req) => { req.input('registrationId', sql.UniqueIdentifier, registrationId); },
    );
    return result.recordset?.[0]?.id ?? null;
}

/**
 * What the phone-sharing consent message needs about one person (3.14.0):
 * how to reach them, whether they already answered the sharing question
 * this convention year (since the year opened), and whether this year's
 * message has gone out. Run in system scope (the person may be outside
 * the current department).
 *
 * @param {number} volunteerId
 * @param {number} year  The active convention year.
 * @returns {Promise<{ id: number, firstName: string, email: string|null,
 *   phone: string|null, canText: boolean, answeredThisYear: boolean,
 *   sentThisYear: boolean }|null>}
 */
export async function getPhoneConsentTarget(volunteerId, year) {
    const result = await exec(
        `SELECT v.id, v.firstName, v.email, v.phone, v.smsCapable, v.sms_opted_in, v.sms_opted_out,
                CAST(CASE WHEN v.share_phone_answered_at IS NOT NULL
                           AND v.share_phone_answered_at >= ISNULL(
                               (SELECT started_at FROM dbo.convention_years WHERE year = @year),
                               DATEFROMPARTS(@year, 1, 1))
                          THEN 1 ELSE 0 END AS BIT) AS answered_this_year,
                CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.phone_consent_messages p
                                       WHERE p.volunteer_id = v.id AND p.year = @year)
                          THEN 1 ELSE 0 END AS BIT) AS sent_this_year
         FROM dbo.volunteer_in v
         WHERE v.id = @id AND v.registration_status NOT IN ('archived', 'deleted');`,
        (req) => {
            req.input('id', sql.Int, volunteerId);
            req.input('year', sql.Int, year);
        },
    );
    const r = result.recordset?.[0];
    if (!r) return null;
    return {
        id: r.id,
        firstName: r.firstName || '',
        email: r.email || null,
        phone: r.phone || null,
        canText: Boolean(r.phone) && r.smsCapable !== false && !!r.sms_opted_in && !r.sms_opted_out,
        answeredThisYear: !!r.answered_this_year,
        sentThisYear: !!r.sent_this_year,
    };
}

/**
 * Claim this year's phone-sharing consent message for one person: adds the
 * phone_consent_messages row unless it is already there. Only the caller
 * that gets true sends, so two triggers at once never send twice.
 *
 * @param {{ volunteerId: number, year: number, departmentId: number|null,
 *           trigger: string }} data
 *        trigger: 'registration' | 'upgrade' | 'invite' | 'publish'
 * @returns {Promise<boolean>} true when this call claimed it
 */
export async function claimPhoneConsentMessage(data) {
    const result = await exec(
        `INSERT INTO dbo.phone_consent_messages (volunteer_id, year, department_id, trigger_source)
         SELECT @id, @year, @dept, @trigger
         WHERE NOT EXISTS (SELECT 1 FROM dbo.phone_consent_messages
                           WITH (UPDLOCK, HOLDLOCK)
                           WHERE volunteer_id = @id AND year = @year);
         SELECT @@ROWCOUNT AS n;`,
        (req) => {
            req.input('id', sql.Int, data.volunteerId);
            req.input('year', sql.Int, data.year);
            req.input('dept', sql.Int, Number.isInteger(data.departmentId) ? data.departmentId : null);
            req.input('trigger', sql.NVarChar(20), String(data.trigger || '').slice(0, 20));
        },
    );
    return Number(result.recordset?.[0]?.n) > 0;
}

/**
 * Record how this year's phone-sharing consent message went out.
 *
 * @param {number} volunteerId
 * @param {number} year
 * @param {string} channels  e.g. "email,sms", or "" when nothing could be sent
 * @returns {Promise<void>}
 */
export async function setPhoneConsentChannels(volunteerId, year, channels) {
    await exec(
        `UPDATE dbo.phone_consent_messages SET channels = @channels
         WHERE volunteer_id = @id AND year = @year;`,
        (req) => {
            req.input('id', sql.Int, volunteerId);
            req.input('year', sql.Int, year);
            req.input('channels', sql.NVarChar(20), String(channels || '').slice(0, 20) || null);
        },
    );
}

/**
 * Placements this year of people with no full account, in departments
 * whose Scheduler needs one (3.14.0, Schedule Analysis "no_account").
 * Row-level security keeps it to the current department.
 *
 * @param {number} year
 * @returns {Promise<Array<{ volunteer_id: number, volunteer_name: string,
 *   shift_id: number, shift_label: string, day_id: number, day_label: string,
 *   location_name: string|null, schedule_assignment_id: number }>>}
 */
export async function getNoAccountPlacementsForYear(year) {
    const result = await exec(
        `SELECT
            ssa.volunteer_id,
            v.firstName + N' ' + v.lastName AS volunteer_name,
            sa.shift_id,
            sh.label               AS shift_label,
            cd.id                  AS day_id,
            cd.label               AS day_label,
            lt.name                AS location_name,
            sa.id                  AS schedule_assignment_id
         FROM      dbo.shift_slot_assignments ssa
         JOIN      dbo.volunteer_in          v   ON v.id   = ssa.volunteer_id
         JOIN      dbo.schedule_assignments  sa  ON sa.id  = ssa.schedule_assignment_id
         JOIN      dbo.shifts                sh  ON sh.id  = sa.shift_id
         JOIN      dbo.sessions              se  ON se.id  = sh.session_id
         JOIN      dbo.convention_days       cd  ON cd.id  = se.convention_day_id
         JOIN      dbo.departments           d   ON d.id   = CAST(SESSION_CONTEXT(N'department_id') AS INT)
         LEFT JOIN dbo.locations_tasks       lt  ON lt.id  = sa.location_task_id
         WHERE  cd.year = @year
           AND  d.schedule_requires_account = 1
           AND  v.passwordHash IS NULL
         ORDER BY cd.id, sh.start_time, v.lastName, v.firstName`,
        (req) => { req.input("year", sql.Int, year); },
    );
    return (result.recordset || []).map((r) => ({
        volunteer_id: r.volunteer_id,
        volunteer_name: r.volunteer_name,
        shift_id: r.shift_id,
        shift_label: r.shift_label,
        day_id: r.day_id,
        day_label: r.day_label,
        location_name: r.location_name ?? null,
        schedule_assignment_id: r.schedule_assignment_id,
    }));
}

// ============================================================
// RECRUITS (3.15.0, TODO #9): yearly requests per department and the
// Decently log. A person serves in a department for a year only when the
// department confirms their request (volunteer_requests). From the year
// in convention setting recruits.first_year (2027) the chain decides who
// is active; earlier years keep the old Decently behaviour.
// ============================================================

/** Statuses still moving through the chain, in step order. */
export const REQUEST_OPEN_STATUSES = Object.freeze([
    'requested', 'department_ok', 'sent_to_congregation', 'congregation_ok', 'convention_ok',
]);

/** Statuses that end a request for the year without confirming it. */
export const REQUEST_DENIED_STATUSES = Object.freeze([
    'denied_department', 'denied_convention', 'denied_congregation', 'denied_final',
]);

/** Every status, for validation. */
export const REQUEST_STATUSES = Object.freeze([...REQUEST_OPEN_STATUSES, 'confirmed', ...REQUEST_DENIED_STATUSES]);

/** Where a request can come from (volunteer_requests.source). */
export const REQUEST_SOURCES = Object.freeze([
    'link', 'question', 'invite_yes', 'invite_maybe', 'reinvite', 'ask', 'decently', 'manual',
]);

/**
 * The first convention year run by the request chain (convention setting
 * recruits.first_year), or null when the setting is missing or invalid.
 *
 * @returns {Promise<number|null>}
 */
export async function getRecruitsFirstYear() {
    const n = Number.parseInt(await getConventionSetting('recruits.first_year'), 10);
    return Number.isInteger(n) && n > 2000 ? n : null;
}

/**
 * Whether a convention year is run by the request chain.
 *
 * @param {number} year
 * @returns {Promise<boolean>}
 */
export async function isRequestChainYear(year) {
    const first = await getRecruitsFirstYear();
    return first !== null && Number.isInteger(year) && year >= first;
}

/**
 * Active departments as the department question and /join offer them.
 * `departments` has no row-level security.
 *
 * @returns {Promise<Array<{ id: number, name: string, slug: string|null }>>}
 */
export async function getJoinableDepartments() {
    const result = await exec(
        `SELECT id, name, slug FROM dbo.departments WHERE active = 1 ORDER BY name;`,
    );
    return (result.recordset || []).map((d) => ({ id: d.id, name: d.name, slug: d.slug || null }));
}

/**
 * Whether a person may not ask a department again: their latest request
 * for it was declined at the last step (denied_final) and the department
 * has not invited them since (a newer request). Run in system scope.
 *
 * @param {number} volunteerId
 * @param {number} departmentId
 * @returns {Promise<boolean>}
 */
export async function isBlockedFromDepartment(volunteerId, departmentId) {
    const result = await exec(
        `SELECT TOP (1) status FROM dbo.volunteer_requests
         WHERE volunteer_id = @vol AND department_id = @dept
         ORDER BY year DESC, id DESC;`,
        (req) => {
            req.input('vol', sql.Int, volunteerId);
            req.input('dept', sql.Int, departmentId);
        },
    );
    return result.recordset?.[0]?.status === 'denied_final';
}

/**
 * Open a request (or reopen one that ended), for a person, a department and
 * a year. An existing open or confirmed request is left as it is, apart
 * from the answer. Run in system scope or in the department.
 *
 * A request that ended (denied_*) is reopened only when `reopen` is true:
 * an invitation answer or a re-invite from the department.
 *
 * @param {{ volunteerId: number, departmentId: number, year: number,
 *           source: string, answer?: 'yes'|'maybe'|null, by?: string|null,
 *           reopen?: boolean }} data
 * @returns {Promise<{ status: string, created: boolean, reopened: boolean }>}
 */
export async function openVolunteerRequest(data) {
    const source = REQUEST_SOURCES.includes(data.source) ? data.source : 'manual';
    const result = await exec(
        `DECLARE @out TABLE (status NVARCHAR(30), created BIT, reopened BIT);
         IF NOT EXISTS (SELECT 1 FROM dbo.volunteer_requests
                        WHERE volunteer_id = @vol AND department_id = @dept AND year = @year)
         BEGIN
             INSERT INTO dbo.volunteer_requests (volunteer_id, department_id, year, source, status, answer, status_by)
             VALUES (@vol, @dept, @year, @source, N'requested', @answer, @by);
             INSERT INTO @out VALUES (N'requested', 1, 0);
         END
         ELSE
         BEGIN
             UPDATE dbo.volunteer_requests
             SET    answer    = COALESCE(@answer, answer),
                    status    = CASE WHEN @reopen = 1 AND status LIKE N'denied[_]%' THEN N'requested' ELSE status END,
                    source    = CASE WHEN @reopen = 1 AND status LIKE N'denied[_]%' THEN @source ELSE source END,
                    note      = CASE WHEN @reopen = 1 AND status LIKE N'denied[_]%' THEN NULL ELSE note END,
                    status_at = CASE WHEN @reopen = 1 AND status LIKE N'denied[_]%' THEN SYSUTCDATETIME() ELSE status_at END,
                    status_by = CASE WHEN @reopen = 1 AND status LIKE N'denied[_]%' THEN @by ELSE status_by END
             OUTPUT inserted.status, 0,
                    CASE WHEN deleted.status LIKE N'denied[_]%' AND inserted.status = N'requested' THEN 1 ELSE 0 END
             INTO   @out
             WHERE  volunteer_id = @vol AND department_id = @dept AND year = @year;
         END
         SELECT TOP (1) status, created, reopened FROM @out;`,
        (req) => {
            req.input('vol', sql.Int, data.volunteerId);
            req.input('dept', sql.Int, data.departmentId);
            req.input('year', sql.Int, data.year);
            req.input('source', sql.NVarChar(20), source);
            req.input('answer', sql.NVarChar(10), data.answer || null);
            req.input('by', sql.NVarChar(200), data.by || null);
            req.input('reopen', sql.Bit, data.reopen === true ? 1 : 0);
        },
    );
    const r = result.recordset?.[0] || {};
    return { status: r.status || 'requested', created: !!r.created, reopened: !!r.reopened };
}

/**
 * Whether a person already belongs somewhere for a year: a department
 * membership, or a request for the year that isn't closed. Used to ask new
 * sign-ups "Which department invited you?" once. Run in system scope.
 *
 * @param {number} volunteerId
 * @param {number} year
 * @returns {Promise<boolean>}
 */
export async function hasDepartmentForYear(volunteerId, year) {
    const result = await exec(
        `SELECT CASE WHEN EXISTS (SELECT 1 FROM dbo.department_members WHERE volunteer_id = @vol)
                       OR EXISTS (SELECT 1 FROM dbo.volunteer_requests
                                  WHERE volunteer_id = @vol AND year = @year
                                    AND status NOT LIKE N'denied[_]%')
                     THEN 1 ELSE 0 END AS has;`,
        (req) => {
            req.input('vol', sql.Int, volunteerId);
            req.input('year', sql.Int, year);
        },
    );
    return Number(result.recordset?.[0]?.has) === 1;
}

/**
 * Whether a person already serves in a department, or already has an open
 * or confirmed request with it for the year ("Ask to join"). Run in system
 * scope.
 *
 * @param {number} volunteerId
 * @param {number} departmentId
 * @param {number} year
 * @returns {Promise<boolean>}
 */
export async function hasRequestOrMembership(volunteerId, departmentId, year) {
    const result = await exec(
        `SELECT CASE WHEN EXISTS (SELECT 1 FROM dbo.department_members
                                  WHERE volunteer_id = @vol AND department_id = @dept AND active_current_year = 1)
                       OR EXISTS (SELECT 1 FROM dbo.volunteer_requests
                                  WHERE volunteer_id = @vol AND department_id = @dept AND year = @year
                                    AND status NOT LIKE N'denied[_]%')
                     THEN 1 ELSE 0 END AS has;`,
        (req) => {
            req.input('vol', sql.Int, volunteerId);
            req.input('dept', sql.Int, departmentId);
            req.input('year', sql.Int, year);
        },
    );
    return Number(result.recordset?.[0]?.has) === 1;
}

/**
 * Move requests of the current department (row-level security) from one
 * set of statuses to another. Only requests in `from` move.
 *
 * @param {{ ids: number[], from: string[], to: string, by: string|null,
 *           note?: string|null, skipMaybe?: boolean }} data
 *        skipMaybe: leave requests whose answer is Maybe (Confirm waits
 *        for a Yes).
 * @returns {Promise<number[]>} The volunteer ids whose request moved.
 */
export async function moveVolunteerRequests(data) {
    const ids = (data.ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    const from = (data.from || []).filter((s) => REQUEST_STATUSES.includes(s));
    if (!ids.length || !from.length || !REQUEST_STATUSES.includes(data.to)) return [];
    const result = await exec(
        `UPDATE r
         SET    status = @to, status_at = SYSUTCDATETIME(), status_by = @by,
                note = COALESCE(@note, CASE WHEN @to LIKE N'denied[_]%' THEN r.note ELSE NULL END)
         OUTPUT inserted.volunteer_id
         FROM   dbo.volunteer_requests r
         WHERE  r.id IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids))
           AND  r.status IN (SELECT value FROM OPENJSON(@from))
           AND  (@skipMaybe = 0 OR ISNULL(r.answer, N'yes') <> N'maybe');`,
        (req) => {
            req.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids));
            req.input('from', sql.NVarChar(sql.MAX), JSON.stringify(from));
            req.input('to', sql.NVarChar(30), data.to);
            req.input('by', sql.NVarChar(200), data.by || null);
            req.input('note', sql.NVarChar(400), data.note || null);
            req.input('skipMaybe', sql.Bit, data.skipMaybe ? 1 : 0);
        },
    );
    return (result.recordset || []).map((r) => r.volunteer_id);
}

/**
 * Confirm requests (step 5) of the current department: each becomes
 * `confirmed`, and the person's membership is made (or kept) and set
 * active for the year when it is the active year. Maybes are skipped.
 *
 * @param {number[]} ids  volunteer_requests.id
 * @param {string|null} by
 * @returns {Promise<number>} How many were confirmed.
 */
export async function confirmVolunteerRequests(ids, by) {
    const clean = (ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (!clean.length) return 0;
    const result = await exec(
        `DECLARE @done TABLE (volunteer_id INT, department_id INT, year INT);
         DECLARE @activeYear INT = (SELECT year FROM dbo.convention_years WHERE status = 'active');

         UPDATE r
         SET    status = N'confirmed', status_at = SYSUTCDATETIME(), status_by = @by, note = NULL
         OUTPUT inserted.volunteer_id, inserted.department_id, inserted.year INTO @done
         FROM   dbo.volunteer_requests r
         WHERE  r.id IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids))
           AND  r.status = N'convention_ok'
           AND  ISNULL(r.answer, N'yes') <> N'maybe';

         INSERT INTO dbo.department_members (volunteer_id, department_id, active_current_year)
         SELECT d.volunteer_id, d.department_id, 0
         FROM   @done d
         WHERE  NOT EXISTS (SELECT 1 FROM dbo.department_members m
                            WHERE m.volunteer_id = d.volunteer_id AND m.department_id = d.department_id);

         UPDATE m
         SET    m.active_current_year    = 1,
                m.decently_import        = 1,
                m.decently_imported_time = COALESCE(m.decently_imported_time, SYSUTCDATETIME())
         FROM   dbo.department_members m
         JOIN   @done d ON d.volunteer_id = m.volunteer_id AND d.department_id = m.department_id
         WHERE  d.year = @activeYear;

         SELECT COUNT(*) AS n FROM @done;`,
        (req) => {
            req.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(clean));
            req.input('by', sql.NVarChar(200), by || null);
        },
    );
    const sets = result.recordsets || [];
    return Number(sets[sets.length - 1]?.[0]?.n) || 0;
}

/**
 * Decline requests at step 5 (denied_final) in the current department: the
 * person is taken off the department's roster for the year (inactive) and
 * /join and the department question stop offering the department to them
 * until it invites them again.
 *
 * @param {number[]} ids
 * @param {string|null} by
 * @param {string|null} note
 * @returns {Promise<number>}
 */
export async function declineVolunteerRequestsFinal(ids, by, note) {
    const moved = await moveVolunteerRequests({ ids, from: ['convention_ok', 'confirmed'], to: 'denied_final', by, note });
    if (!moved.length) return 0;
    await exec(
        `UPDATE m SET m.active_current_year = 0
         FROM dbo.department_members m
         WHERE m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
           AND m.volunteer_id IN (SELECT CAST(value AS INT) FROM OPENJSON(@vols));`,
        (req) => { req.input('vols', sql.NVarChar(sql.MAX), JSON.stringify(moved)); },
    );
    return moved.length;
}

/**
 * The current department's requests for a year, with what the Recruits
 * page shows (row-level security keeps it to the department). People are
 * read in the all_volunteers scope: someone who serves in another
 * department is hidden from this one otherwise.
 *
 * @param {number} year
 * @returns {Promise<Array<{ id: number, volunteerId: number, firstName: string,
 *   lastName: string, suffix: string|null, email: string|null, phone: string|null,
 *   congregation: string|null, source: string, status: string, answer: string|null,
 *   statusAt: Date, statusBy: string|null, note: string|null, createdAt: Date,
 *   returning: boolean }>>}
 */
export async function getDepartmentRequests(year) {
    const result = await withScope('all_volunteers', () => exec(
        `SELECT r.id, r.volunteer_id, r.source, r.status, r.answer, r.status_at, r.status_by,
                r.note, r.created_at,
                CAST(CASE WHEN ISNULL(v.details_checked_year, 0) < r.year THEN 0 ELSE 1 END AS BIT) AS details_checked,
                ${congregationHeldSql('v')} AS congregation_held,
                v.firstName, v.lastName, v.suffix, v.email, v.phone, v.congregation,
                ${standardsProfileSql('v')},
                CAST(CASE WHEN m.volunteer_id IS NULL THEN 0 ELSE 1 END AS BIT) AS returning
         FROM   dbo.volunteer_requests r
         JOIN   dbo.volunteer_in v ON v.id = r.volunteer_id
         LEFT JOIN dbo.department_members m
                ON m.volunteer_id = r.volunteer_id AND m.department_id = r.department_id
         WHERE  r.year = @year
           AND  r.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
           AND  v.registration_status NOT IN ('archived', 'deleted')
         ORDER  BY v.lastName, v.firstName;`,
        (req) => { req.input('year', sql.Int, year); },
    ));
    return (result.recordset || []).map(_requestRow);
}

/**
 * Map a request row for the pages.
 *
 * @param {object} r
 * @returns {object}
 */
function _requestRow(r) {
    return {
        id: r.id,
        volunteerId: r.volunteer_id,
        departmentId: r.department_id ?? null,
        departmentName: r.department_name ?? null,
        firstName: r.firstName || '',
        lastName: r.lastName || '',
        suffix: r.suffix || null,
        email: r.email || null,
        phone: r.phone || null,
        congregation: r.congregation || null,
        source: r.source,
        status: r.status,
        answer: r.answer || null,
        statusAt: r.status_at,
        statusBy: r.status_by || null,
        note: r.note || null,
        createdAt: r.created_at,
        returning: !!r.returning,
        // 3.27.0: whether they checked their details for the request's year.
        detailsChecked: !!r.details_checked,
        // 3.29.0: Decently wouldn't recognize their congregation.
        congregationHeld: !!r.congregation_held,
        // 3.16.0: what the role standards check reads (the route turns it
        // into a fit flag and drops it before the page sees it).
        profile: standardsProfileOf(r),
    };
}

/**
 * Every department's requests for a year that wait on the convention
 * (Volunteer Services: steps 2–4), with department names. Run in system
 * scope.
 *
 * @param {number} year
 * @returns {Promise<object[]>} Rows as getDepartmentRequests(), plus departmentId / departmentName.
 */
export async function getConventionRequests(year) {
    // 3.16.0: system scope, as documented (it ran in the department's scope
    // in 3.15.0 and so saw only Volunteer Services' own requests).
    const result = await withScope('system', () => exec(
        `SELECT r.id, r.volunteer_id, r.department_id, d.name AS department_name,
                r.source, r.status, r.answer, r.status_at, r.status_by, r.note, r.created_at,
                CAST(CASE WHEN ISNULL(v.details_checked_year, 0) < r.year THEN 0 ELSE 1 END AS BIT) AS details_checked,
                ${congregationHeldSql('v')} AS congregation_held,
                v.firstName, v.lastName, v.suffix, v.email, v.phone, v.congregation,
                ${standardsProfileSql('v')},
                CAST(0 AS BIT) AS returning
         FROM   dbo.volunteer_requests r
         JOIN   dbo.volunteer_in v ON v.id = r.volunteer_id
         JOIN   dbo.departments d  ON d.id = r.department_id
         WHERE  r.year = @year
           AND  r.status IN (N'department_ok', N'sent_to_congregation', N'congregation_ok')
           AND  v.registration_status NOT IN ('archived', 'deleted')
         ORDER  BY v.lastName, v.firstName, d.name;`,
        (req) => { req.input('year', sql.Int, year); },
    ));
    return (result.recordset || []).map(_requestRow);
}

/**
 * How many of a year's requests are at each status, across every
 * department (3.16.5: the Volunteer Services step bar's totals). Run in
 * system scope; counts only, no people.
 *
 * @param {number} year
 * @returns {Promise<Record<string, number>>} e.g. { requested: 4, confirmed: 12 }
 */
export async function getRequestStatusCounts(year) {
    const result = await withScope('system', () => exec(
        `SELECT r.status, COUNT(*) AS n
         FROM   dbo.volunteer_requests r
         JOIN   dbo.volunteer_in v ON v.id = r.volunteer_id
         WHERE  r.year = @year
           AND  v.registration_status NOT IN ('archived', 'deleted')
         GROUP  BY r.status;`,
        (req) => { req.input('year', sql.Int, year); },
    ));
    return Object.fromEntries((result.recordset || []).map((r) => [r.status, Number(r.n) || 0]));
}

/**
 * Move requests anywhere (Volunteer Services, system scope): the same as
 * moveVolunteerRequests() without the department limit.
 *
 * @param {{ ids: number[], from: string[], to: string, by: string|null, note?: string|null }} data
 * @returns {Promise<number[]>}
 */
export async function moveVolunteerRequestsAnyDepartment(data) {
    return withScope('system', () => moveVolunteerRequests(data));
}

/**
 * People with a completed registration, no department and no open or
 * confirmed request this year: the unassigned pool (Volunteer Services
 * view, show only). Run in system scope.
 *
 * @param {number} year
 * @returns {Promise<Array<{ id: number, firstName: string, lastName: string,
 *   suffix: string|null, email: string|null, phone: string|null, createdAt: Date|null }>>}
 */
export async function getUnassignedPool(year) {
    // 3.16.0: system scope, as documented (in the department's scope other
    // departments' members looked unassigned).
    const result = await withScope('system', () => exec(
        `SELECT v.id, v.firstName, v.lastName, v.suffix, v.email, v.phone, v.registration_completed_at
         FROM   dbo.volunteer_in v
         WHERE  v.registration_status = 'completed'
           AND  NOT EXISTS (SELECT 1 FROM dbo.department_members m WHERE m.volunteer_id = v.id)
           AND  NOT EXISTS (SELECT 1 FROM dbo.volunteer_requests r
                            WHERE r.volunteer_id = v.id AND r.year = @year
                              AND r.status NOT LIKE N'denied[_]%')
         ORDER  BY v.lastName, v.firstName;`,
        (req) => { req.input('year', sql.Int, year); },
    ));
    return (result.recordset || []).map((v) => ({
        id: v.id,
        firstName: v.firstName || '',
        lastName: v.lastName || '',
        suffix: v.suffix || null,
        email: v.email || null,
        phone: v.phone || null,
        createdAt: v.registration_completed_at ?? null,
    }));
}

/**
 * How many requests wait on the person asking (the Tools badge):
 * the department's steps 1 and 5, and (with Volunteer Services) every
 * department's steps 2 and 4.
 *
 * @param {number} year
 * @param {{ department: boolean, convention: boolean }} can
 * @returns {Promise<number>}
 */
export async function countRequestsWaiting(year, can) {
    let n = 0;
    if (can.department) {
        const r = await exec(
            `SELECT COUNT(*) AS n FROM dbo.volunteer_requests
             WHERE year = @year AND department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
               AND status IN (N'requested', N'convention_ok');`,
            (req) => { req.input('year', sql.Int, year); },
        );
        n += Number(r.recordset?.[0]?.n) || 0;
    }
    if (can.convention) {
        const r = await withScope('system', () => exec(
            `SELECT COUNT(*) AS n FROM dbo.volunteer_requests
             WHERE year = @year AND status IN (N'department_ok', N'congregation_ok');`,
            (req) => { req.input('year', sql.Int, year); },
        ));
        n += Number(r.recordset?.[0]?.n) || 0;
    }
    return n;
}

/**
 * What the current department has to do before the congregations can answer
 * (3.27.0, the dashboard): people to review, and people approved who haven't
 * been sent to Decently. Those held back because of their congregation
 * (3.29.0) are counted apart.
 *
 * @param {number} year
 * @returns {Promise<{ toReview: number, toSend: number, held: number }>}
 */
export async function getDecentlyToDo(year) {
    const result = await withScope('all_volunteers', () => exec(
        `SELECT ISNULL(SUM(CASE WHEN x.status = N'requested' THEN 1 ELSE 0 END), 0) AS toReview,
                ISNULL(SUM(CASE WHEN x.status = N'department_ok' AND x.held = 0 THEN 1 ELSE 0 END), 0) AS toSend,
                ISNULL(SUM(CASE WHEN x.status = N'department_ok' AND x.held = 1 THEN 1 ELSE 0 END), 0) AS held
         FROM (
             SELECT r.status, ${congregationHeldSql('v')} AS held
             FROM   dbo.volunteer_requests r
             JOIN   dbo.volunteer_in v ON v.id = r.volunteer_id
             WHERE  r.year = @year
               AND  r.status IN (N'requested', N'department_ok')
               AND  r.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
               AND  v.registration_status NOT IN ('archived', 'deleted')
         ) x;`,
        (req) => { req.input('year', sql.Int, year); },
    ));
    const { toReview, toSend, held } = result.recordset[0];
    return { toReview, toSend, held };
}

/**
 * Decently export rows for a chain year: the current department's requests
 * the department approved (department_ok), with the columns Decently
 * expects. People are read in the all_volunteers scope.
 *
 * @param {number} year
 * @returns {Promise<Array<{ id: number, firstName: string|null, lastName: string|null,
 *   suffix: string|null, email: string|null, phone: string|null,
 *   congregation: string|null, role: string|null, notes: string|null }>>}
 */
export async function getRequestExportRows(year) {
    const result = await withScope('all_volunteers', () => exec(
        `SELECT v.id, v.firstName, v.lastName, v.suffix, v.email, v.phone, v.congregation,
                ${congregationHeldSql('v')} AS congregation_held,
                ps.position_names AS role,
                n.note AS notes
         FROM   dbo.volunteer_requests r
         JOIN   dbo.volunteer_in v ON v.id = r.volunteer_id
         LEFT JOIN dbo.department_members m
                ON m.volunteer_id = v.id AND m.department_id = r.department_id
         LEFT JOIN dbo.volunteer_notes n
                ON n.volunteer_id = v.id AND n.department_id = r.department_id
         ${positionSummarySql("m")}
         WHERE  r.year = @year
           AND  r.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
           AND  r.status = N'department_ok'
           AND  v.registration_status NOT IN ('archived', 'deleted')
         ORDER  BY v.lastName, v.firstName;`,
        (req) => { req.input('year', sql.Int, year); },
    ));
    return result.recordset || [];
}

/**
 * The department's Decently export went out (3.15.0): its approved requests
 * (department_ok) for these people move to sent_to_congregation.
 *
 * @param {number} year
 * @param {number[]} volunteerIds
 * @param {string|null} by
 * @returns {Promise<number>} How many moved.
 */
export async function markRequestsSentToCongregation(year, volunteerIds, by) {
    const ids = (volunteerIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (!ids.length) return 0;
    const result = await exec(
        `UPDATE dbo.volunteer_requests
         SET    status = N'sent_to_congregation', status_at = SYSUTCDATETIME(), status_by = @by
         WHERE  year = @year
           AND  department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
           AND  status = N'department_ok'
           AND  volunteer_id IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids));
         SELECT @@ROWCOUNT AS n;`,
        (req) => {
            req.input('year', sql.Int, year);
            req.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids));
            req.input('by', sql.NVarChar(200), by || null);
        },
    );
    return Number(result.recordset?.[0]?.n) || 0;
}

/**
 * Apply a Decently import to a chain year's requests in the current
 * department. Volunteer Services and the congregation have both answered
 * outside the app, so:
 *   - matched people → convention_ok (step 5 waits for the department);
 *     a matched person with no request gets one (source 'decently');
 *   - people sent (sent_to_congregation) and missing from the file →
 *     denied_congregation.
 * Nobody is activated: only Confirm does that.
 *
 * @param {number} year
 * @param {number[]} matchedIds  volunteer ids matched to file rows
 * @param {string|null} by
 * @returns {Promise<{ approved: number[], notApproved: number[] }>}
 */
export async function applyRequestImport(year, matchedIds, by) {
    const ids = (matchedIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    const result = await withScope('all_volunteers', () => exec(
        `DECLARE @dept INT = CAST(SESSION_CONTEXT(N'department_id') AS INT);
         DECLARE @approved TABLE (volunteer_id INT);
         DECLARE @missing  TABLE (volunteer_id INT);

         INSERT INTO dbo.volunteer_requests (volunteer_id, department_id, year, source, status, status_by)
         SELECT j.id, @dept, @year, N'decently', N'convention_ok', @by
         FROM   (SELECT DISTINCT CAST(value AS INT) AS id FROM OPENJSON(@ids)) j
         JOIN   dbo.volunteer_in v ON v.id = j.id
         WHERE  NOT EXISTS (SELECT 1 FROM dbo.volunteer_requests r
                            WHERE r.volunteer_id = j.id AND r.department_id = @dept AND r.year = @year);

         UPDATE r
         SET    status = N'convention_ok', status_at = SYSUTCDATETIME(), status_by = @by, note = NULL
         FROM   dbo.volunteer_requests r
         WHERE  r.department_id = @dept AND r.year = @year
           AND  r.volunteer_id IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids))
           AND  r.status IN (N'requested', N'department_ok', N'sent_to_congregation',
                             N'congregation_ok', N'denied_congregation', N'denied_convention');

         INSERT INTO @approved
         SELECT r.volunteer_id FROM dbo.volunteer_requests r
         WHERE  r.department_id = @dept AND r.year = @year AND r.status = N'convention_ok'
           AND  r.volunteer_id IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids));

         UPDATE r
         SET    status = N'denied_congregation', status_at = SYSUTCDATETIME(), status_by = @by,
                note = N'Not in the Decently file'
         OUTPUT inserted.volunteer_id INTO @missing
         FROM   dbo.volunteer_requests r
         WHERE  r.department_id = @dept AND r.year = @year
           AND  r.status = N'sent_to_congregation'
           AND  r.volunteer_id NOT IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids));

         SELECT N'approved' AS kind, volunteer_id FROM @approved
         UNION ALL
         SELECT N'missing', volunteer_id FROM @missing;`,
        (req) => {
            req.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids));
            req.input('year', sql.Int, year);
            req.input('by', sql.NVarChar(200), by || null);
        },
    ));
    const sets = result.recordsets || [];
    const rows = sets[sets.length - 1] || [];
    return {
        approved: rows.filter((r) => r.kind === 'approved').map((r) => r.volunteer_id),
        notApproved: rows.filter((r) => r.kind === 'missing').map((r) => r.volunteer_id),
    };
}

/**
 * The volunteer ids the current department has sent to the congregation
 * this year and not yet heard back about (the import's "not in the file"
 * list for chain years).
 *
 * @param {number} year
 * @returns {Promise<number[]>}
 */
export async function getSentRequestVolunteerIds(year) {
    const result = await exec(
        `SELECT volunteer_id FROM dbo.volunteer_requests
         WHERE year = @year AND department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
           AND status = N'sent_to_congregation';`,
        (req) => { req.input('year', sql.Int, year); },
    );
    return (result.recordset || []).map((r) => r.volunteer_id);
}

/**
 * Write one Decently run to the log (decently_runs + decently_run_people),
 * in the current department.
 *
 * @param {{ year: number, kind: 'export'|'import', runBy: string|null,
 *           fileName: string|null,
 *           people: Array<{ volunteerId: number|null, firstName?: string|null,
 *             lastName?: string|null, email?: string|null, phone?: string|null,
 *             congregation?: string|null,
 *             outcome: 'sent'|'approved'|'not_approved'|'not_in_app' }> }} run
 * @returns {Promise<number|null>} The run id.
 */
export async function logDecentlyRun(run) {
    const people = (run.people || []).map((p) => ({
        volunteer_id: Number.isInteger(p.volunteerId) ? p.volunteerId : null,
        first_name: p.firstName ? String(p.firstName).slice(0, 100) : null,
        last_name: p.lastName ? String(p.lastName).slice(0, 100) : null,
        email: p.email ? String(p.email).slice(0, 255) : null,
        phone: p.phone ? String(p.phone).slice(0, 30) : null,
        congregation: p.congregation ? String(p.congregation).slice(0, 255) : null,
        outcome: p.outcome,
    }));
    const count = (o) => people.filter((p) => p.outcome === o).length;
    const result = await exec(
        `DECLARE @dept INT = CAST(SESSION_CONTEXT(N'department_id') AS INT);
         DECLARE @run TABLE (id INT);
         INSERT INTO dbo.decently_runs
                (department_id, year, kind, run_by, file_name,
                 sent_count, approved_count, not_approved_count, not_in_app_count)
         OUTPUT inserted.id INTO @run
         VALUES (@dept, @year, @kind, @by, @file, @sent, @approved, @notApproved, @notInApp);

         INSERT INTO dbo.decently_run_people
                (run_id, department_id, volunteer_id, first_name, last_name, email, phone, congregation, outcome)
         SELECT (SELECT id FROM @run), @dept, j.volunteer_id, j.first_name, j.last_name, j.email,
                j.phone, j.congregation, j.outcome
         FROM OPENJSON(@people) WITH (
             volunteer_id INT, first_name NVARCHAR(100), last_name NVARCHAR(100),
             email NVARCHAR(255), phone NVARCHAR(30), congregation NVARCHAR(255),
             outcome NVARCHAR(20)) j;

         SELECT id FROM @run;`,
        (req) => {
            req.input('year', sql.Int, run.year);
            req.input('kind', sql.NVarChar(10), run.kind);
            req.input('by', sql.NVarChar(200), run.runBy || null);
            req.input('file', sql.NVarChar(260), run.fileName ? String(run.fileName).slice(0, 260) : null);
            req.input('sent', sql.Int, count('sent'));
            req.input('approved', sql.Int, count('approved'));
            req.input('notApproved', sql.Int, count('not_approved'));
            req.input('notInApp', sql.Int, count('not_in_app'));
            req.input('people', sql.NVarChar(sql.MAX), JSON.stringify(people));
        },
    );
    const sets = result.recordsets || [];
    return sets[sets.length - 1]?.[0]?.id ?? null;
}

/**
 * The current department's Decently runs, newest first (Recruits →
 * Decently history).
 *
 * @param {number|null} [year]  Only this year when given.
 * @returns {Promise<Array<{ id: number, year: number, kind: string, runAt: Date,
 *   runBy: string|null, fileName: string|null, sent: number, approved: number,
 *   notApproved: number, notInApp: number }>>}
 */
export async function getDecentlyRuns(year = null) {
    const result = await exec(
        `SELECT id, year, kind, run_at, run_by, file_name,
                sent_count, approved_count, not_approved_count, not_in_app_count,
                CAST(CASE WHEN blob_name IS NULL THEN 0 ELSE 1 END AS BIT) AS has_file,
                file_removed_at
         FROM   dbo.decently_runs
         WHERE  department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
           AND  (@year IS NULL OR year = @year)
         ORDER  BY run_at DESC, id DESC;`,
        (req) => { req.input('year', sql.Int, Number.isInteger(year) ? year : null); },
    );
    return (result.recordset || []).map((r) => ({
        id: r.id,
        year: r.year,
        kind: r.kind,
        runAt: r.run_at,
        runBy: r.run_by || null,
        fileName: r.file_name || null,
        sent: r.sent_count,
        approved: r.approved_count,
        notApproved: r.not_approved_count,
        notInApp: r.not_in_app_count,
        // 3.17.0: the run's own file is kept (Download original), or was
        // removed when its year closed.
        hasFile: !!r.has_file,
        fileRemovedAt: r.file_removed_at || null,
    }));
}

/**
 * Point a Decently run at its stored file (3.17.0, lib/decentlyFiles.js),
 * in the current department.
 *
 * @param {number} runId
 * @param {string} blobName
 * @param {number} bytes
 * @returns {Promise<void>}
 */
export async function setDecentlyRunFile(runId, blobName, bytes) {
    await exec(
        `UPDATE dbo.decently_runs
         SET    blob_name = @blob, file_bytes = @bytes, file_removed_at = NULL
         WHERE  id = @run AND department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT);`,
        (req) => {
            req.input('run', sql.Int, runId);
            req.input('blob', sql.NVarChar(300), blobName);
            req.input('bytes', sql.Int, Number.isInteger(bytes) ? bytes : null);
        },
    );
}

/**
 * A Decently run's stored file in the current department (3.17.0), or null
 * when it has none.
 *
 * @param {number} runId
 * @returns {Promise<{ id: number, kind: string, year: number, fileName: string|null, blobName: string }|null>}
 */
export async function getDecentlyRunFile(runId) {
    const result = await exec(
        `SELECT id, kind, year, file_name, blob_name
         FROM   dbo.decently_runs
         WHERE  id = @run AND department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
           AND  blob_name IS NOT NULL;`,
        (req) => { req.input('run', sql.Int, runId); },
    );
    const r = result.recordset?.[0];
    return r ? { id: r.id, kind: r.kind, year: r.year, fileName: r.file_name || null, blobName: r.blob_name } : null;
}

/**
 * Every department's Decently runs of a year that still have a file
 * (3.17.0, rollover retention). System scope.
 *
 * @param {number} year
 * @returns {Promise<Array<{ id: number, blobName: string }>>}
 */
export async function getDecentlyFilesForYear(year) {
    const result = await withScope('system', () => exec(
        `SELECT id, blob_name FROM dbo.decently_runs
         WHERE  year = @year AND blob_name IS NOT NULL;`,
        (req) => { req.input('year', sql.Int, year); },
    ));
    return (result.recordset || []).map((r) => ({ id: r.id, blobName: r.blob_name }));
}

/**
 * Rollover retention (3.17.0): mark the runs whose files were deleted, and
 * remove the people of every run of that year (all departments). The runs
 * and their counts stay. System scope.
 *
 * @param {number} year
 * @param {number[]} removedRunIds  Runs whose blob was deleted.
 * @returns {Promise<void>}
 */
export async function clearDecentlyYear(year, removedRunIds) {
    await withScope('system', () => exec(
        `UPDATE dbo.decently_runs
         SET    blob_name = NULL, file_removed_at = SYSUTCDATETIME()
         WHERE  id IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids));

         DELETE p
         FROM   dbo.decently_run_people p
         JOIN   dbo.decently_runs r ON r.id = p.run_id
         WHERE  r.year = @year;`,
        (req) => {
            req.input('year', sql.Int, year);
            req.input('ids', sql.NVarChar(sql.MAX), JSON.stringify((removedRunIds || []).filter(Number.isInteger)));
        },
    ));
}

/**
 * The people of one Decently run in the current department.
 *
 * @param {number} runId
 * @returns {Promise<Array<{ volunteerId: number|null, firstName: string|null,
 *   lastName: string|null, email: string|null, phone: string|null,
 *   congregation: string|null, outcome: string }>>}
 */
export async function getDecentlyRunPeople(runId) {
    const result = await exec(
        `SELECT volunteer_id, first_name, last_name, email, phone, congregation, outcome
         FROM   dbo.decently_run_people
         WHERE  run_id = @run AND department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
         ORDER  BY last_name, first_name;`,
        (req) => { req.input('run', sql.Int, runId); },
    );
    return (result.recordset || []).map((p) => ({
        volunteerId: p.volunteer_id ?? null,
        firstName: p.first_name || null,
        lastName: p.last_name || null,
        email: p.email || null,
        phone: p.phone || null,
        congregation: p.congregation || null,
        outcome: p.outcome,
    }));
}

/**
 * Counts for Department Settings' setup cards (3.8.0), for the current
 * department (row-level security scopes every table). `year` is the active
 * convention year, for the year-based lists (locations, shift alerts).
 *
 * @param {number} year
 * @returns {Promise<{ crews: number, departmentRoles: number, crewRoles: number,
 *   positions: number, peopleWithPositions: number, oversightNodes: number,
 *   locations: number, scheduleRules: number, shiftAlerts: number,
 *   capacityAlerts: number }>}
 */
export async function getDepartmentSetupSummary(year) {
    const result = await exec(
        `SELECT
             (SELECT COUNT(*) FROM dbo.scheduler_categories WHERE active = 1)                      AS crews,
             (SELECT COUNT(*) FROM dbo.crew_roles WHERE active = 1 AND category_id IS NULL)        AS department_roles,
             (SELECT COUNT(*) FROM dbo.crew_roles WHERE active = 1 AND category_id IS NOT NULL)    AS crew_roles,
             (SELECT COUNT(*) FROM dbo.positions WHERE active = 1)                                 AS positions,
             (SELECT COUNT(DISTINCT mp.volunteer_id)
                FROM dbo.member_positions mp
                JOIN dbo.positions p ON p.id = mp.position_id AND p.active = 1
               WHERE p.is_default = 0)                                                             AS people_with_positions,
             (SELECT COUNT(*) FROM dbo.oversight_structure)                                        AS oversight_nodes,
             (SELECT COUNT(*) FROM dbo.locations_tasks WHERE active = 1 AND year = @year)          AS locations,
             (SELECT COUNT(*) FROM dbo.schedule_analysis_rules WHERE active = 1)                   AS schedule_rules,
             (SELECT COUNT(*) FROM dbo.shift_alert_schedules WHERE active = 1 AND year = @year)    AS shift_alerts,
             (SELECT COUNT(*) FROM dbo.capacity_alert_rules WHERE active = 1)                      AS capacity_alerts;`,
        (req) => { req.input('year', sql.Int, year); },
    );
    const r = result.recordset?.[0] || {};
    return {
        crews: r.crews ?? 0,
        departmentRoles: r.department_roles ?? 0,
        crewRoles: r.crew_roles ?? 0,
        positions: r.positions ?? 0,
        peopleWithPositions: r.people_with_positions ?? 0,
        oversightNodes: r.oversight_nodes ?? 0,
        locations: r.locations ?? 0,
        scheduleRules: r.schedule_rules ?? 0,
        shiftAlerts: r.shift_alerts ?? 0,
        capacityAlerts: r.capacity_alerts ?? 0,
    };
}

/**
 * Remember the department a person last worked in, so their next sign-in
 * starts there. Must run in system scope: with row-level security on, the
 * person's own volunteer_in row may be hidden in the department they are
 * leaving or joining (a convention admin need not be a member).
 *
 * @param {number} volunteerId
 * @param {number} departmentId
 * @returns {Promise<void>}
 */
export async function setLastDepartment(volunteerId, departmentId) {
    await exec(
        `UPDATE dbo.volunteer_in
         SET last_department_id = @departmentId
         WHERE id = @volunteerId;`,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
            req.input('departmentId', sql.Int, departmentId);
        },
    );
}

/**
 * Everyone, with all of their department memberships, for the Volunteer
 * Services "People & Departments" directory (multi-department phase 2d).
 * Runs in `convention` scope, so people from every department (and people
 * in none) are included, with every department's positions (3d-8c; was
 * `all_volunteers`, which hides other departments' positions). Archived
 * accounts are left out.
 *
 * @returns {Promise<Array<{
 *   id: number,
 *   firstName: string|null,
 *   lastName: string|null,
 *   suffix: string|null,
 *   email: string|null,
 *   phone: string|null,
 *   registrationStatus: string|null,
 *   isConventionAdmin: boolean,
 *   memberships: Array<{
 *     departmentId: number,
 *     departmentName: string,
 *     positions: string|null,   position names there (3d-8c; was role)
 *     tier: number|null,        highest position tier there
 *     active: boolean,
 *     approved: boolean,
 *     exported: boolean,
 *     disapprovedYear: number|null,
 *   }>,
 * }>>}
 */
export async function getPeopleDirectory() {
    const result = await withScope("convention", () => exec(`
        SELECT
            v.id,
            v.firstName,
            v.lastName,
            v.suffix,
            v.email,
            v.phone,
            v.registration_status AS registrationStatus,
            CAST(ISNULL(v.is_convention_admin, 0) AS BIT) AS isConventionAdmin,
            (
                SELECT m.department_id                      AS departmentId,
                       d.name                               AS departmentName,
                       ps.position_names                    AS positions,
                       ps.top_tier                          AS tier,
                       CAST(m.active_current_year AS BIT)   AS active,
                       CAST(m.decently_import AS BIT)       AS approved,
                       CAST(m.decently_exported AS BIT)     AS exported,
                       m.disapproved_year                   AS disapprovedYear
                FROM dbo.department_members m
                JOIN dbo.departments d ON d.id = m.department_id
                ${positionSummarySql("m")}
                WHERE m.volunteer_id = v.id
                ORDER BY d.id
                FOR JSON PATH
            ) AS membershipsJson
        FROM dbo.volunteer_in v
        WHERE v.registration_status <> 'archived'
        ORDER BY v.lastName, v.firstName, v.id;
    `));

    return (result.recordset || []).map((r) => {
        let memberships = [];
        try {
            memberships = r.membershipsJson ? JSON.parse(r.membershipsJson) : [];
        } catch {
            memberships = [];
        }
        const { membershipsJson, ...person } = r;
        return {
            ...person,
            memberships: memberships.map((m) => ({
                ...m,
                active: m.active === true || m.active === 1,
                approved: m.approved === true || m.approved === 1,
                exported: m.exported === true || m.exported === 1,
            })),
        };
    });
}

/**
 * Decide which department owns an inbound SMS (multi-department phase 2c).
 * A text arrives from a phone number, not from a department, so the rules
 * are applied in order:
 *   1. The message is a shift SMS code → that shift's department.
 *   2. The person belongs to exactly one department → that department.
 *   3. The person has a shift today → the department of their current or
 *      next shift (else their last one today).
 *   4. Otherwise → Volunteer Services (department 1 if it doesn't exist).
 * Unknown callers (no volunteer) go straight to rule 4.
 *
 * Must run in "system" scope (the webhook's default), so it can see every
 * department's shifts and memberships.
 *
 * @param {{
 *   volunteerId: number|null,
 *   shiftId?:    number|null,
 *   today:       string,   // convention-local date, YYYY-MM-DD
 *   nowTime:     string,   // convention-local time, HH:MM:SS
 * }} params
 * @returns {Promise<number>} department id
 */
export async function resolveSmsDepartment({ volunteerId, shiftId = null, today, nowTime }) {
    const result = await exec(
        `
        DECLARE @dept INT = NULL;

        -- 1. Shift code
        IF @shiftId IS NOT NULL
            SELECT @dept = department_id FROM dbo.shifts WHERE id = @shiftId;

        -- 2. Only one membership
        IF @dept IS NULL AND @volunteerId IS NOT NULL
           AND (SELECT COUNT(*) FROM dbo.department_members WHERE volunteer_id = @volunteerId) = 1
            SELECT @dept = department_id FROM dbo.department_members WHERE volunteer_id = @volunteerId;

        -- 3. Today's current or next shift (else the last one today)
        IF @dept IS NULL AND @volunteerId IS NOT NULL
            SELECT TOP (1) @dept = sh.department_id
            FROM   dbo.shift_slot_assignments ssa
            JOIN   dbo.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
            JOIN   dbo.shifts sh               ON sh.id = sa.shift_id
            JOIN   dbo.sessions se             ON se.id = sh.session_id
            JOIN   dbo.convention_days cd      ON cd.id = se.convention_day_id
            WHERE  ssa.volunteer_id = @volunteerId
              AND  cd.convention_date = @today
            ORDER  BY CASE WHEN sh.end_time >= @nowTime THEN 0 ELSE 1 END,
                      CASE WHEN sh.end_time >= @nowTime THEN sh.start_time END,
                      sh.end_time DESC;

        -- 4. Volunteer Services
        IF @dept IS NULL
            SELECT @dept = id FROM dbo.departments
            WHERE  slug = N'volunteer-services' AND active = 1;

        SELECT ISNULL(@dept, 1) AS department_id;
        `,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId ?? null);
            req.input('shiftId', sql.Int, shiftId ?? null);
            req.input('today', sql.VarChar(10), today);
            req.input('nowTime', sql.VarChar(8), nowTime);
        },
    );
    return result.recordset?.[0]?.department_id ?? 1;
}

/**
 * Fetch all volunteers granted access to a specific category.
 * Used by the oversight access-management UI.
 *
 * @param {number} categoryId
 * @returns {Promise<Array<{volunteer_id:number, full_name:string,
 *   granted_by:number, granted_at:Date}>>}
 */
export async function getVolunteersForSchedulerCategory(categoryId) {
    const result = await exec(
        `
        SELECT
            sca.volunteer_id,
            CONCAT(v.firstName, ' ', v.lastName) AS full_name,
            sca.granted_by,
            sca.granted_at
        FROM dbo.scheduler_category_access sca
        JOIN dbo.volunteer_in v ON v.id = sca.volunteer_id
        WHERE sca.category_id = @categoryId
        ORDER BY full_name;
        `,
        (req) => {
            req.input('categoryId', sql.Int, categoryId);
        },
    );
    return result.recordset || [];
}

/**
 * Grant a volunteer access to a sensitive scheduler category.
 * Uses MERGE to avoid duplicate-key errors on repeat grants.
 *
 * @param {number} volunteerId
 * @param {number} categoryId
 * @param {number} grantedBy - volunteer_in.id of the granting OVERSEER+
 * @returns {Promise<void>}
 */
export async function grantSchedulerCategoryAccess(volunteerId, categoryId, grantedBy) {
    await exec(
        `
        MERGE dbo.scheduler_category_access AS target
        USING (SELECT @volunteerId AS volunteer_id, @categoryId AS category_id) AS source
            ON target.volunteer_id = source.volunteer_id
           AND target.category_id  = source.category_id
        WHEN NOT MATCHED THEN
            INSERT (volunteer_id, category_id, granted_by, granted_at)
            VALUES (@volunteerId, @categoryId, @grantedBy, SYSUTCDATETIME());
        `,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
            req.input('categoryId', sql.Int, categoryId);
            req.input('grantedBy', sql.Int, grantedBy);
        },
    );
}

/**
 * Revoke a volunteer's access to a sensitive scheduler category.
 *
 * @param {number} volunteerId
 * @param {number} categoryId
 * @returns {Promise<boolean>}
 */
export async function revokeSchedulerCategoryAccess(volunteerId, categoryId) {
    const result = await exec(
        `
        DELETE FROM dbo.scheduler_category_access
        WHERE volunteer_id = @volunteerId
          AND category_id  = @categoryId;
        `,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
            req.input('categoryId', sql.Int, categoryId);
        },
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

// ============================================================
// Convention Days
// ============================================================

/**
 * Fetch all convention days for a given year.
 * @param {number} year
 * @returns {Promise<Array<{id:number, year:number, label:string,
 *   convention_date:Date, program_start:string, program_end:string, notes:string|null}>>}
 */
export async function getConventionDays(year) {
    const result = await exec(
        `
        SELECT id, year, label, convention_date, program_start, program_end, notes, schedulable
        FROM dbo.convention_days
        WHERE year = @year
        ORDER BY convention_date;
    `,
        (req) => {
            req.input("year", sql.Int, year);
        },
    );
    return result.recordset || [];
}

/**
 * Create a convention day.
 * @param {{year:number, label:string, convention_date:string,
 *   program_start:string, program_end:string, notes?:string|null}} data
 * @returns {Promise<number>}
 */
export async function createConventionDay(data) {
    const result = await exec(
        `
        INSERT INTO dbo.convention_days (year, label, convention_date, program_start, program_end, notes, schedulable)
        OUTPUT INSERTED.id
        VALUES (@year, @label, @convention_date, @program_start, @program_end, @notes, @schedulable);
    `,
        (req) => {
            req.input("year", sql.Int, data.year);
            req.input("label", sql.NVarChar(50), data.label.trim());
            req.input(
                "convention_date",
                sql.Date,
                new Date(data.convention_date.slice(0, 10) + "T12:00:00Z"),
            );
            req.input("program_start", sql.NVarChar(8), data.program_start);
            req.input("program_end", sql.NVarChar(8), data.program_end);
            req.input("notes", sql.NVarChar(500), data.notes?.trim() || null);
            req.input("schedulable", sql.Bit, data.schedulable !== false ? 1 : 0);
        },
    );
    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error("INSERT convention_days did not return id.");
    return id;
}

/**
 * Update a convention day.
 * @param {number} id
 * @param {{label:string, convention_date:string,
 *   program_start:string, program_end:string, notes?:string|null}} data
 * @returns {Promise<boolean>}
 */
export async function updateConventionDay(id, data) {
    const result = await exec(
        `
        UPDATE dbo.convention_days
        SET label           = @label,
            convention_date = @convention_date,
            program_start   = @program_start,
            program_end     = @program_end,
            notes           = @notes,
            schedulable     = @schedulable
        WHERE id = @id;
    `,
        (req) => {
            req.input("id", sql.Int, id);
            req.input("label", sql.NVarChar(50), data.label.trim());
            req.input(
                "convention_date",
                sql.Date,
                new Date(data.convention_date.slice(0, 10) + "T12:00:00Z"),
            );
            req.input("program_start", sql.NVarChar(8), data.program_start);
            req.input("program_end", sql.NVarChar(8), data.program_end);
            req.input("notes", sql.NVarChar(500), data.notes?.trim() || null);
            req.input("schedulable", sql.Bit, data.schedulable !== false ? 1 : 0);
        },
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * SQL that deletes the shifts matching `shiftScope` (dbo.shifts `sh`) and
 * everything hanging off them, inside the caller's transaction (3.8.2):
 * seats, alert log, attendance and invitations for those shifts, Schedule
 * Analysis findings that name them, then their locations (cascading role
 * seats, rendezvous points and any seats left) and the shifts themselves
 * (cascading double booking). Campaigns sent for a shift are kept and
 * unlinked (invitation_batches.shift_id = NULL).
 *
 * Declares @delShifts and sets @shiftsDeleted (INT): use it once per batch.
 * Tables that a schema may not have yet (demo) are guarded with OBJECT_ID
 * (lib/sql.js rewrites dbo. to demo. there, inside the guard too).
 *
 * @param {string} shiftScope  e.g. "sh.id = @id" or "sh.session_id = @id".
 * @returns {string}
 */
function deleteShiftsSql(shiftScope) {
    return `
        DECLARE @delShifts TABLE (id INT PRIMARY KEY);
        INSERT INTO @delShifts (id) SELECT sh.id FROM dbo.shifts sh WHERE ${shiftScope};

        DELETE ssa FROM dbo.shift_slot_assignments ssa
            JOIN dbo.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
            WHERE sa.shift_id IN (SELECT id FROM @delShifts);
        DELETE FROM dbo.shift_alert_log WHERE shift_id IN (SELECT id FROM @delShifts);
        DELETE FROM dbo.attendance      WHERE shift_id IN (SELECT id FROM @delShifts);
        DELETE FROM dbo.invitations     WHERE shift_id IN (SELECT id FROM @delShifts);
        IF OBJECT_ID(N'dbo.invitation_batches', N'U') IS NOT NULL
            UPDATE dbo.invitation_batches SET shift_id = NULL
                WHERE shift_id IN (SELECT id FROM @delShifts);
        IF OBJECT_ID(N'dbo.schedule_violations', N'U') IS NOT NULL
            DELETE FROM dbo.schedule_violations
                WHERE shift_id   IN (SELECT id FROM @delShifts)
                   OR shift_id_2 IN (SELECT id FROM @delShifts);
        DELETE FROM dbo.schedule_assignments WHERE shift_id IN (SELECT id FROM @delShifts);
        DELETE FROM dbo.shifts WHERE id IN (SELECT id FROM @delShifts);
        DECLARE @shiftsDeleted INT = @@ROWCOUNT;
    `;
}

/**
 * Thrown by deleteConventionDay() when the day can't go (3.8.2): `code`
 * 'day_has_counts' — the day has parking counts, which are real data and
 * are not deleted with it. `count` is how many.
 */
export class DayDeleteError extends Error {
    /**
     * @param {string} code
     * @param {string} message
     * @param {number} [count]
     */
    constructor(code, message, count = 0) {
        super(message);
        this.name = 'DayDeleteError';
        /** @type {string} */
        this.code = code;
        /** @type {number} */
        this.count = count;
    }
}

/**
 * Delete a convention day and everything under it, in one transaction
 * (3.8.2; before, Schedule Analysis findings, publish history, blackouts,
 * AI blackout suggestions and campaigns could block it with a foreign-key
 * error):
 *  - its sessions and shifts, through deleteShiftsSql() (seats, alert log,
 *    attendance, invitations, findings, locations);
 *  - the day's own attendance, invitations, seats, Schedule Analysis
 *    findings, AI blackout suggestions, volunteers' blackouts for that day,
 *    and publish history (snapshots, then publishes);
 *  - campaigns for the day are kept and unlinked (convention_day_id = NULL).
 * Parking counts are real data: a day that has any is refused with
 * DayDeleteError 'day_has_counts' and nothing changes.
 *
 * @param {number} id
 * @returns {Promise<boolean>} True if the day was deleted.
 * @throws {DayDeleteError}
 */
export async function deleteConventionDay(id) {
    let result;
    try {
        result = await exec(
            `
            SET XACT_ABORT ON;
            DECLARE @counts INT = 0;
            IF OBJECT_ID(N'dbo.parking_counts', N'U') IS NOT NULL
                SET @counts = (SELECT COUNT(*) FROM dbo.parking_counts WHERE convention_day_id = @id);
            IF @counts > 0
            BEGIN
                DECLARE @msg NVARCHAR(200) = CONCAT(N'day_has_counts:', @counts);
                THROW 50431, @msg, 1;
            END

            BEGIN TRANSACTION;

            ${deleteShiftsSql('sh.session_id IN (SELECT se.id FROM dbo.sessions se WHERE se.convention_day_id = @id)')}

            DELETE FROM dbo.shift_slot_assignments  WHERE convention_day_id = @id;
            DELETE FROM dbo.attendance              WHERE convention_day_id = @id;
            DELETE FROM dbo.invitations             WHERE convention_day_id = @id;
            IF OBJECT_ID(N'dbo.schedule_violations', N'U') IS NOT NULL
                DELETE FROM dbo.schedule_violations     WHERE convention_day_id = @id;
            IF OBJECT_ID(N'dbo.ai_blackout_suggestions', N'U') IS NOT NULL
                DELETE FROM dbo.ai_blackout_suggestions WHERE convention_day_id = @id;
            IF OBJECT_ID(N'dbo.volunteer_blackouts', N'U') IS NOT NULL
                DELETE FROM dbo.volunteer_blackouts     WHERE convention_day_id = @id;
            IF OBJECT_ID(N'dbo.schedule_publish_snapshots', N'U') IS NOT NULL
                DELETE sps FROM dbo.schedule_publish_snapshots sps
                    JOIN dbo.schedule_publishes sp ON sp.id = sps.publish_id
                    WHERE sp.convention_day_id = @id;
            IF OBJECT_ID(N'dbo.schedule_publishes', N'U') IS NOT NULL
                DELETE FROM dbo.schedule_publishes      WHERE convention_day_id = @id;
            IF OBJECT_ID(N'dbo.invitation_batches', N'U') IS NOT NULL
                UPDATE dbo.invitation_batches SET convention_day_id = NULL WHERE convention_day_id = @id;

            DELETE FROM dbo.sessions WHERE convention_day_id = @id;
            DELETE FROM dbo.convention_days WHERE id = @id;
            DECLARE @deleted INT = @@ROWCOUNT;

            COMMIT TRANSACTION;
            SELECT @deleted AS deleted;
            `,
            (req) => {
                req.input("id", sql.Int, id);
            },
        );
    } catch (err) {
        const msg = String(err?.originalError?.info?.message || err?.message || '');
        const number = err?.number ?? err?.originalError?.info?.number;
        if (number === 50431 || msg.startsWith('day_has_counts:')) {
            const count = Number(msg.split(':')[1]) || 0;
            throw new DayDeleteError(
                'day_has_counts',
                `This day has ${count} parking count${count === 1 ? '' : 's'}. ` +
                'Counts are kept, so remove them first, then delete the day.',
                count,
            );
        }
        throw err;
    }
    return Number(result.recordset?.[0]?.deleted ?? 0) > 0;
}
// ============================================================
// Sessions
// ============================================================

/**
 * Fetch all sessions for a convention day, ordered by session_order.
 * @param {number} conventionDayId
 * @returns {Promise<Array<{id:number, convention_day_id:number, label:string,
 *   session_order:number, start_time:string, end_time:string, notes:string|null}>>}
 */
export async function getSessions(conventionDayId) {
    const result = await exec(
        `
        SELECT id, convention_day_id, label, session_order, start_time, end_time, notes
        FROM dbo.sessions
        WHERE convention_day_id = @dayId
        ORDER BY start_time;
    `,
        (req) => {
            req.input("dayId", sql.Int, conventionDayId);
        },
    );
    return result.recordset || [];
}
/**
 * Fetch all schedulable convention days together with their sessions.
 * Non-schedulable days (e.g. training days) are excluded.
 * Session start/end times are returned as integer minutes from midnight
 * so the client never has to handle mssql epoch-anchored Date objects.
 *
 * @returns {Promise<Array<{
 *   id:              number,
 *   year:            number,
 *   label:           string,
 *   convention_date: string,
 *   sessions: Array<{
 *     id:            number,
 *     label:         string,
 *     session_order: number,
 *     startMin:      number,
 *     endMin:        number
 *   }>
 * }>>}
 */
export async function getConventionDaysWithSessions() {
    const result = await exec(`
        SELECT
            cd.id                                         AS day_id,
            cd.year,
            cd.label,
            CONVERT(varchar(10), cd.convention_date, 23) AS convention_date,
            s.id                                          AS session_id,
            s.label                                       AS session_label,
            s.session_order,
            DATEPART(HOUR,   s.start_time) * 60
                + DATEPART(MINUTE, s.start_time)          AS start_min,
            DATEPART(HOUR,   s.end_time)   * 60
                + DATEPART(MINUTE, s.end_time)            AS end_min
        FROM   dbo.convention_days cd
        LEFT JOIN dbo.sessions     s
               ON s.convention_day_id = cd.id
        WHERE  cd.schedulable = 1
        ORDER  BY cd.convention_date, s.session_order, s.start_time;
    `);

    const dayMap = new Map();
    for (const row of result.recordset || []) {
        if (!dayMap.has(row.day_id)) {
            dayMap.set(row.day_id, {
                id: row.day_id,
                year: row.year,
                label: row.label,
                convention_date: row.convention_date,
                sessions: [],
            });
        }
        if (row.session_id != null) {
            dayMap.get(row.day_id).sessions.push({
                id: row.session_id,
                label: row.session_label,
                session_order: row.session_order,
                startMin: row.start_min,
                endMin: row.end_min,
            });
        }
    }

    return [...dayMap.values()];
}

/**
 * Create a session.
 * @param {{convention_day_id:number, label:string, session_order:number,
 *   start_time:string, end_time:string, notes?:string|null}} data
 * @returns {Promise<number>}
 */
export async function createSession(data) {
    const result = await exec(
        `
        INSERT INTO dbo.sessions (convention_day_id, label, session_order, start_time, end_time, notes)
        OUTPUT INSERTED.id
        VALUES (@dayId, @label, @session_order, @start_time, @end_time, @notes);
    `,
        (req) => {
            req.input("dayId", sql.Int, data.convention_day_id);
            req.input("label", sql.NVarChar(50), data.label.trim());
            req.input("session_order", sql.Int, Number(data.session_order));
            req.input("start_time", sql.NVarChar(8), data.start_time);
            req.input("end_time", sql.NVarChar(8), data.end_time);
            req.input("notes", sql.NVarChar(500), data.notes?.trim() || null);
        },
    );
    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error("INSERT sessions did not return id.");
    return id;
}

/**
 * Update a session.
 * @param {number} id
 * @param {{label:string, session_order:number,
 *   start_time:string, end_time:string, notes?:string|null}} data
 * @returns {Promise<boolean>}
 */
export async function updateSession(id, data) {
    const result = await exec(
        `
        UPDATE dbo.sessions
        SET label         = @label,
            session_order = @session_order,
            start_time    = @start_time,
            end_time      = @end_time,
            notes         = @notes
        WHERE id = @id;
    `,
        (req) => {
            req.input("id", sql.Int, id);
            req.input("label", sql.NVarChar(50), data.label.trim());
            req.input("session_order", sql.Int, Number(data.session_order));
            req.input("start_time", sql.NVarChar(8), data.start_time);
            req.input("end_time", sql.NVarChar(8), data.end_time);
            req.input("notes", sql.NVarChar(500), data.notes?.trim() || null);
        },
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Clear T-15 alert log entries for a shift so the dupe guard resets.
 *
 * Called after a shift's start_time is updated so the rolling T-15
 * scheduler can fire again for the new time. Only removes rows with
 * schedule_id IS NULL and alert_category = 't15min' — burst alert
 * history (schedule_id NOT NULL) is intentionally preserved.
 *
 * @param {number} shiftId
 * @returns {Promise<void>}
 */
export async function clearT15AlertsForShift(shiftId) {
    await exec(
        `DELETE FROM dbo.shift_alert_log
         WHERE shift_id       = @shiftId
           AND alert_category = 't15min'
           AND schedule_id    IS NULL;`,
        (req) => { req.input('shiftId', sql.Int, shiftId); },
    );
}

/**
 * Delete a session and ALL its child data, in one transaction (3.8.2):
 * its shifts through deleteShiftsSql() (seats, alert log, attendance,
 * invitations, findings, locations; campaigns unlinked), then attendance
 * and invitations recorded against the session itself, then the session.
 *
 * @param {number} id
 * @returns {Promise<boolean>} True if the session was deleted.
 */
export async function deleteSession(id) {
    const result = await exec(`
        SET XACT_ABORT ON;
        BEGIN TRANSACTION;

        ${deleteShiftsSql('sh.session_id = @id')}

        DELETE FROM dbo.attendance  WHERE session_id = @id;
        DELETE FROM dbo.invitations WHERE session_id = @id;
        DELETE FROM dbo.sessions WHERE id = @id;
        DECLARE @deleted INT = @@ROWCOUNT;

        COMMIT TRANSACTION;
        SELECT @deleted AS deleted;
    `, (req) => { req.input('id', sql.Int, id); });

    return Number(result.recordset?.[0]?.deleted ?? 0) > 0;
}

// ============================================================
// Shifts
// ============================================================

/**
 * Fetch all shifts for a session.
 * category_id is LEFT JOINed to scheduler_categories — meeting shifts
 * (is_meeting = 1) have no category and return NULL for those columns.
 *
 * When filterUserId is provided (non-OVERSEER+ callers), shifts whose
 * category is marked is_sensitive = 1 are excluded unless the volunteer
 * has a row in dbo.scheduler_category_access for that category.
 * Pass null for OVERSEER+ callers to bypass filtering entirely.
 *
 * @param {number} sessionId
 * @param {number|null} [filterUserId=null] - volunteer_in.id of the
 *   requesting user, or null to return all shifts regardless of sensitivity.
 * @returns {Promise<Array<{id:number, session_id:number,
 *   category_id:number|null, dept_key:string|null,
 *   category_name:string|null, category_color:string|null,
 *   label:string, start_time:string, end_time:string, notes:string|null,
 *   invitable:boolean, sms_code:string|null, is_meeting:boolean}>>}
 */
export async function getShifts(sessionId, filterUserId = null) {
    const sensitivityFilter = filterUserId != null
        ? `AND (
               s.category_id IS NULL
               OR NOT EXISTS (
                   SELECT 1 FROM dbo.scheduler_categories sc2
                   WHERE sc2.id = s.category_id AND sc2.is_sensitive = 1
               )
               OR EXISTS (
                   SELECT 1 FROM dbo.scheduler_category_access sca
                   WHERE sca.volunteer_id = @filterUserId
                     AND sca.category_id  = s.category_id
               )
           )`
        : '';

    const result = await exec(
        `
        SELECT
            s.id, s.session_id, s.category_id,
            sc.dept_key,
            sc.name  AS category_name,
            sc.color AS category_color,
            s.label, s.start_time, s.end_time,
            s.notes, s.invitable,
            s.sms_code, s.is_meeting,
            (SELECT STRING_AGG(CAST(db.category_id AS NVARCHAR(12)), ',')
             FROM dbo.shift_double_booking db
             WHERE db.shift_id = s.id) AS double_booking_ids,
            (SELECT dsc.id, dsc.name, dsc.color
             FROM dbo.shift_double_booking db
             JOIN dbo.scheduler_categories dsc ON dsc.id = db.category_id
             WHERE db.shift_id = s.id
             ORDER BY dsc.sort_order, dsc.name
             FOR JSON PATH) AS double_booking_json
        FROM dbo.shifts s
        LEFT JOIN dbo.scheduler_categories sc ON sc.id = s.category_id
        WHERE s.session_id = @sessionId
        ${sensitivityFilter}
        ORDER BY s.start_time, s.label;
        `,
        (req) => {
            req.input('sessionId', sql.Int, sessionId);
            if (filterUserId != null) req.input('filterUserId', sql.Int, filterUserId);
        },
    );
    return (result.recordset || []).map((r) => {
        // Crews this shift may overlap with in the Scheduler (3.1.0). The
        // shift's own crew is stored the same way but shown as the separate
        // "same crew" switch, so it is split out here.
        const own = r.category_id ?? null;
        const ids = parseIdList(r.double_booking_ids);
        /** @type {Array<{id:number, name:string, color:string|null}>} */
        let crews = [];
        try {
            crews = r.double_booking_json ? JSON.parse(r.double_booking_json) : [];
        } catch {
            crews = [];
        }
        return {
            ...r,
            double_booking_category_ids: ids.filter((id) => id !== own),
            allow_same_crew: own != null && ids.includes(own),
            double_booking_crews: crews.filter((c) => c.id !== own),
        };
    });
}

/**
 * Parse a comma-separated id list (STRING_AGG output) into numbers.
 *
 * @param {string|null|undefined} list
 * @returns {number[]}
 */
function parseIdList(list) {
    return String(list || '')
        .split(',')
        .map((s) => Number(s))
        .filter((n) => Number.isInteger(n) && n > 0);
}

/**
 * Normalise the crews (scheduler_categories ids) a shift may overlap with,
 * as JSON for the @doubleBooking parameter (3.1.0). `undefined` means "not
 * sent — leave as is" and becomes null.
 *
 * @param {Array<number|string>|undefined|null} ids
 * @returns {string|null}
 */
function doubleBookingJson(ids) {
    if (ids === undefined) return null;
    const clean = [...new Set((Array.isArray(ids) ? ids : [])
        .map((v) => Number(v))
        .filter((n) => Number.isInteger(n) && n > 0))];
    return JSON.stringify(clean);
}

/**
 * SQL that replaces a shift's double-booking crews (3.1.0): the ids in the
 * JSON array @doubleBooking other than the shift's own crew, plus the own
 * crew when @sameCrew = 1 ("Allow overlapping shifts of the same crew").
 * Built from the shift row as it is now, so a changed crew is followed.
 * Does nothing when @doubleBooking is NULL. Unknown crew ids are ignored;
 * meeting shifts never get any. Rows take the shift's own department.
 *
 * @param {string} shiftIdExpr  SQL for the shift id, e.g. "@id".
 * @returns {string}
 */
function saveDoubleBookingSql(shiftIdExpr) {
    return `
        IF @doubleBooking IS NOT NULL
        BEGIN
            DELETE FROM dbo.shift_double_booking WHERE shift_id = ${shiftIdExpr};
            INSERT INTO dbo.shift_double_booking (shift_id, category_id, department_id)
            SELECT DISTINCT s.id, sc.id, s.department_id
            FROM dbo.shifts s
            JOIN dbo.scheduler_categories sc
              ON (    sc.id IN (SELECT TRY_CAST(j.value AS INT) FROM OPENJSON(@doubleBooking) j)
                  AND sc.id <> ISNULL(s.category_id, -1))
              OR (ISNULL(@sameCrew, 0) = 1 AND sc.id = s.category_id)
            WHERE s.id = ${shiftIdExpr}
              AND ISNULL(s.is_meeting, 0) = 0;
        END
    `;
}

/**
 * Create a shift.
 *
 * `double_booking_category_ids`: other crews this shift may overlap with in
 * the Scheduler; `allow_same_crew`: overlapping shifts of its own crew too
 * (3.1.0, shift_double_booking).
 *
 * Seats are set per location, by role (3.4.0), so a new shift has none until
 * a location is assigned.
 *
 * @param {{session_id:number, category_id?:number|null, label:string,
 *   start_time:string, end_time:string,
 *   notes?:string|null, sms_code?:string|null, is_meeting?:boolean,
 *   double_booking_category_ids?:number[], allow_same_crew?:boolean}} data
 * @returns {Promise<number>} New shift id.
 */
export async function createShift(data) {
    const result = await exec(
        `
        SET XACT_ABORT ON;
        BEGIN TRANSACTION;

        DECLARE @ins TABLE (id INT);
        INSERT INTO dbo.shifts
            (session_id, category_id, label, start_time, end_time,
             notes, sms_code, is_meeting)
        OUTPUT INSERTED.id INTO @ins
        VALUES (@sessionId, @categoryId, @label, @start_time, @end_time,
                @notes, @smsCode, @isMeeting);
        DECLARE @newId INT = (SELECT TOP 1 id FROM @ins);

        ${saveDoubleBookingSql('@newId')}

        COMMIT TRANSACTION;
        SELECT @newId AS id;
        `,
        (req) => {
            req.input('sessionId', sql.Int, data.session_id);
            req.input('categoryId', sql.Int, data.category_id ?? null);
            req.input('label', sql.NVarChar(50), data.label.trim());
            req.input('start_time', sql.NVarChar(8), data.start_time);
            req.input('end_time', sql.NVarChar(8), data.end_time);
            req.input('notes', sql.NVarChar(500), data.notes?.trim() || null);
            req.input('smsCode', sql.NVarChar(8), data.sms_code?.trim() || null);
            req.input('isMeeting', sql.Bit, data.is_meeting ? 1 : 0);
            req.input('doubleBooking', sql.NVarChar(sql.MAX),
                doubleBookingJson(data.double_booking_category_ids ?? []));
            req.input('sameCrew', sql.Bit, data.allow_same_crew ? 1 : 0);
        },
    );
    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error('INSERT shifts did not return id.');
    return id;
}
/**
 * SQL expression: sort rank of a crew role's tier — lead 0, assistant 1,
 * member 2 (3.4.0). Seats, leader rows and pickers list roles in this order.
 *
 * @param {string} r  Alias of the dbo.crew_roles row.
 * @returns {string}
 */
function roleTierRankSql(r) {
    return `(CASE ${r}.tier WHEN 'lead' THEN 0 WHEN 'assistant' THEN 1 ELSE 2 END)`;
}

/**
 * SQL scalar subquery: the role a crew uses by default for a tier (3.4.0) —
 * its own active role of that tier first, else the department's (crew-less)
 * one the crew hasn't marked not needed (3.16.2), lowest sort order. NULL
 * when there is none.
 *
 * @param {'lead'|'assistant'|'member'} tier
 * @param {string} categoryExpr    SQL expression for the crew (scheduler_categories id).
 * @param {string} departmentExpr  SQL expression for the department id.
 * @returns {string}
 */
function defaultRoleIdSql(tier, categoryExpr, departmentExpr) {
    return `(SELECT TOP 1 dr.id
             FROM dbo.crew_roles dr
             WHERE dr.active = 1 AND dr.tier = '${tier}'
               AND (dr.category_id = ${categoryExpr}
                    OR (dr.category_id IS NULL AND dr.department_id = ${departmentExpr}
                        AND NOT EXISTS (SELECT 1 FROM dbo.crew_role_overrides nn
                                        WHERE nn.role_id = dr.id AND nn.category_id = ${categoryExpr}
                                          AND nn.not_needed = 1)))
             ORDER BY CASE WHEN dr.category_id IS NULL THEN 1 ELSE 0 END, dr.sort_order, dr.id)`;
}

/**
 * SQL condition: volunteer `volExpr` holds position `positionExpr` (an active
 * position, 3.4.0 role requirements).
 *
 * @param {string} volExpr       SQL expression for the volunteer id.
 * @param {string} positionExpr  SQL expression for the positions id.
 * @returns {string}
 */
function holdsPositionSql(volExpr, positionExpr) {
    return `EXISTS (
        SELECT 1
        FROM   dbo.member_positions mpq
        JOIN   dbo.positions pq ON pq.id = mpq.position_id AND pq.active = 1
        WHERE  mpq.volunteer_id = ${volExpr}
          AND  mpq.position_id  = ${positionExpr})`;
}

/**
 * SQL condition: volunteer `volExpr` meets the requirement of crew role row
 * `r` (3.4.0) — no requirement, the required permission (position or grant,
 * holdsPermissionSql()), or the required position.
 *
 * @param {string} volExpr  SQL expression for the volunteer id.
 * @param {string} r        Alias of the dbo.crew_roles row.
 * @returns {string}
 */
function meetsRoleRequirementSql(volExpr, r) {
    return `((${r}.required_permission IS NULL OR ${holdsPermissionSql(volExpr, `${r}.required_permission`)})
         AND (${r}.required_position_id IS NULL OR ${holdsPositionSql(volExpr, `${r}.required_position_id`)}))`;
}

/**
 * SQL that brings slot assignments back in line with the seats the Scheduler
 * grid draws, for the locations matching `scope` (a predicate on
 * dbo.schedule_assignments alias `sa`; dbo.shifts is `sh`).
 *
 * Seats by role (3.4.0): each shift_role_slots row draws seats
 * 0..max_count−1 of its role. A person in a seat the grid no longer draws
 * (index past the role's Max, a role the location no longer has) moves to an
 * empty seat of the same role, lowest first; failing that, to an empty seat
 * of a member role with no requirement (crew role order); anyone left over
 * goes back to the Scheduler pool (row deleted). People in seats the grid
 * still draws never move. Shifts with no crew have no seats in the grid and
 * are left alone.
 *
 * Declares and fills table variable @slotReport (action 'moved' or
 * 'returned'); select it with SLOT_REPORT_SELECT_SQL. Run inside the
 * caller's transaction so a preview can roll back (table variables keep
 * their rows through a rollback).
 *
 * @param {string} scope  e.g. "sa.shift_id = @id" or "sa.id = @id".
 * @returns {string}
 */
function reconcileSlotsSql(scope) {
    return `
        DECLARE @slotReport TABLE (
            volunteer_id INT, schedule_assignment_id INT, convention_day_id INT,
            action NVARCHAR(20), from_role_id INT NULL, from_index INT, to_index INT NULL);

        DECLARE @slotCap TABLE (sa_id INT, role_id INT, cap INT, ord INT, open_member BIT,
                                PRIMARY KEY (sa_id, role_id));
        INSERT INTO @slotCap (sa_id, role_id, cap, ord, open_member)
        SELECT rs.schedule_assignment_id, rs.role_id, rs.max_count,
               ROW_NUMBER() OVER (PARTITION BY rs.schedule_assignment_id
                                  ORDER BY ${roleTierRankSql('r')}, r.sort_order, r.id),
               CASE WHEN r.tier = 'member' AND r.required_permission IS NULL
                         AND r.required_position_id IS NULL THEN 1 ELSE 0 END
        FROM dbo.shift_role_slots rs
        JOIN dbo.crew_roles r            ON r.id  = rs.role_id
        JOIN dbo.schedule_assignments sa ON sa.id = rs.schedule_assignment_id
        JOIN dbo.shifts sh               ON sh.id = sa.shift_id
        WHERE ${scope};

        DECLARE @slotNeed TABLE (id INT PRIMARY KEY, sa_id INT, role_id INT, ord INT, pri INT);
        INSERT INTO @slotNeed (id, sa_id, role_id, ord, pri)
        SELECT ssa.id, ssa.schedule_assignment_id, ssa.role_id,
               ROW_NUMBER() OVER (PARTITION BY ssa.schedule_assignment_id, ssa.role_id
                                  ORDER BY ssa.slot_index, ssa.id),
               ROW_NUMBER() OVER (PARTITION BY ssa.schedule_assignment_id
                                  ORDER BY ISNULL(${roleTierRankSql('cr')}, 3), ssa.slot_index, ssa.id)
        FROM dbo.shift_slot_assignments ssa
        JOIN dbo.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
        JOIN dbo.shifts sh               ON sh.id = sa.shift_id
        LEFT JOIN dbo.crew_roles cr      ON cr.id = ssa.role_id
        WHERE (${scope})
          AND sh.category_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM @slotCap c
                          WHERE c.sa_id = ssa.schedule_assignment_id
                            AND c.role_id = ssa.role_id
                            AND ssa.slot_index >= 0 AND ssa.slot_index < c.cap);

        DECLARE @slotMaxCap INT = (SELECT ISNULL(MAX(c.cap), 0) FROM @slotCap c
                                   WHERE c.sa_id IN (SELECT sa_id FROM @slotNeed));
        DECLARE @slotFree TABLE (sa_id INT, role_id INT, slot_index INT, ord INT,
                                 open_ord INT NULL, used BIT NOT NULL DEFAULT 0,
                                 PRIMARY KEY (sa_id, role_id, slot_index));
        WITH n AS (
            SELECT TOP (@slotMaxCap) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) - 1 AS i
            FROM sys.all_columns)
        INSERT INTO @slotFree (sa_id, role_id, slot_index, ord, open_ord)
        SELECT c.sa_id, c.role_id, n.i,
               ROW_NUMBER() OVER (PARTITION BY c.sa_id, c.role_id ORDER BY n.i),
               CASE WHEN c.open_member = 1 THEN c.ord * 10000 + n.i END
        FROM @slotCap c
        JOIN n ON n.i < c.cap
        WHERE c.sa_id IN (SELECT sa_id FROM @slotNeed)
          AND NOT EXISTS (SELECT 1
                          FROM dbo.shift_slot_assignments ssa
                          WHERE ssa.schedule_assignment_id = c.sa_id
                            AND ssa.role_id = c.role_id
                            AND ssa.slot_index = n.i
                            AND ssa.id NOT IN (SELECT id FROM @slotNeed));

        -- 1) An empty seat of the same role.
        DECLARE @slotMove TABLE (id INT PRIMARY KEY, sa_id INT, role_id INT, slot_index INT);
        INSERT INTO @slotMove (id, sa_id, role_id, slot_index)
        SELECT nd.id, nd.sa_id, f.role_id, f.slot_index
        FROM @slotNeed nd
        JOIN @slotFree f ON f.sa_id = nd.sa_id AND f.role_id = nd.role_id AND f.ord = nd.ord;

        UPDATE f SET f.used = 1
        FROM @slotFree AS f
        JOIN @slotMove m ON m.sa_id = f.sa_id AND m.role_id = f.role_id AND m.slot_index = f.slot_index;

        -- 2) Else an empty seat of a member role with no requirement.
        WITH rest AS (
            SELECT nd.id, nd.sa_id,
                   ROW_NUMBER() OVER (PARTITION BY nd.sa_id ORDER BY nd.pri) AS rn
            FROM @slotNeed nd
            WHERE nd.id NOT IN (SELECT id FROM @slotMove)),
        openSeat AS (
            SELECT f.sa_id, f.role_id, f.slot_index,
                   ROW_NUMBER() OVER (PARTITION BY f.sa_id ORDER BY f.open_ord) AS rn
            FROM @slotFree f
            WHERE f.open_ord IS NOT NULL AND f.used = 0)
        INSERT INTO @slotMove (id, sa_id, role_id, slot_index)
        SELECT rest.id, rest.sa_id, o.role_id, o.slot_index
        FROM rest
        JOIN openSeat o ON o.sa_id = rest.sa_id AND o.rn = rest.rn;

        UPDATE ssa
        SET    role_id    = m.role_id,
               slot_index = m.slot_index
        OUTPUT inserted.volunteer_id, inserted.schedule_assignment_id, inserted.convention_day_id,
               N'moved', deleted.role_id, deleted.slot_index, inserted.slot_index
        INTO   @slotReport
        FROM   dbo.shift_slot_assignments ssa
        JOIN   @slotMove m         ON m.id = ssa.id;

        DELETE ssa
        OUTPUT deleted.volunteer_id, deleted.schedule_assignment_id, deleted.convention_day_id,
               N'returned', deleted.role_id, deleted.slot_index, NULL
        INTO   @slotReport
        FROM   dbo.shift_slot_assignments ssa
        JOIN   @slotNeed nd ON nd.id = ssa.id
        WHERE  nd.id NOT IN (SELECT id FROM @slotMove);
    `;
}

/**
 * SQL select-list columns for a seat's crew role (3.4.0): role_id,
 * role_name, role_short, role_tier, role_color, role_sort, duty, and
 * member_roles — how many
 * member roles the seat's location has (lib/crewRoleText.js tags a member
 * seat in texts only when there is more than one).
 *
 * @param {string} ssa  Alias of the dbo.shift_slot_assignments row.
 * @param {string} sa   Alias of its dbo.schedule_assignments row.
 * @param {string} cr   Alias of a LEFT JOIN dbo.crew_roles ON id = ssa.role_id.
 * @returns {string}
 */
function seatRoleSelectSql(ssa, sa, cr) {
    return `${cr}.id          AS role_id,
             ${cr}.name        AS role_name,
             ${cr}.short_label AS role_short,
             ${cr}.tier        AS role_tier,
             ${cr}.color       AS role_color,
             ${cr}.sort_order  AS role_sort,
             ${ssa}.duty        AS duty,
             (SELECT COUNT(*)
              FROM dbo.shift_role_slots mrs
              JOIN dbo.crew_roles mr ON mr.id = mrs.role_id
              WHERE mrs.schedule_assignment_id = ${sa}.id
                AND mr.tier = 'member' AND mrs.max_count > 0) AS member_roles`;
}

/**
 * The role fields of a row selected with seatRoleSelectSql() (3.4.0).
 *
 * @param {Record<string, any>} r
 * @returns {{ role_id: number|null, role_name: string, role_short: string,
 *             role_tier: 'lead'|'assistant'|'member', role_color: string|null,
 *             member_roles: number, duty: string|null }}
 */
function seatRoleFields(r) {
    return {
        role_id: r.role_id ?? null,
        role_name: r.role_name || '',
        role_short: r.role_short || '',
        role_tier: r.role_tier === 'lead' || r.role_tier === 'assistant' ? r.role_tier : 'member',
        role_color: r.role_color || null,
        member_roles: Number(r.member_roles) || 0,
        duty: r.duty || null,
    };
}

/**
 * @typedef {object} LocationLeader
 * @property {number} volunteer_id
 * @property {string} firstName
 * @property {string} lastName
 * @property {string|null} phone
 * @property {string} role_name
 * @property {string} role_short
 * @property {'lead'|'assistant'} role_tier
 */

/**
 * The leaders of shift locations (3.4.0): everyone in a lead- or
 * assistant-tier seat, leads first, then by role order and last name. Used
 * for the contact rows on schedules and the dashboard (before 3.4.0: the
 * one Keyman and Keyman Assistant).
 *
 * @param {number[]} assignmentIds  schedule_assignments ids.
 * @returns {Promise<Map<number, LocationLeader[]>>} By location id.
 */
export async function getLocationLeaders(assignmentIds) {
    /** @type {Map<number, LocationLeader[]>} */
    const byLocation = new Map();
    const ids = [...new Set(assignmentIds.filter((n) => Number.isInteger(n)))];
    if (ids.length === 0) return byLocation;
    const result = await exec(
        `SELECT ssa.schedule_assignment_id, ssa.volunteer_id, v.firstName, v.lastName, v.phone,
                cr.name AS role_name, cr.short_label AS role_short, cr.tier AS role_tier
         FROM dbo.shift_slot_assignments ssa
         JOIN dbo.crew_roles cr  ON cr.id = ssa.role_id AND cr.tier IN ('lead', 'assistant')
         JOIN dbo.volunteer_in v ON v.id  = ssa.volunteer_id
         WHERE ssa.schedule_assignment_id IN (SELECT CAST([value] AS INT) FROM OPENJSON(@ids))
         ORDER BY ssa.schedule_assignment_id, ${roleTierRankSql('cr')}, cr.sort_order, v.lastName, v.firstName;`,
        (req) => req.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)),
    );
    for (const r of result.recordset || []) {
        if (!byLocation.has(r.schedule_assignment_id)) byLocation.set(r.schedule_assignment_id, []);
        byLocation.get(r.schedule_assignment_id).push({
            volunteer_id: r.volunteer_id,
            firstName: r.firstName || '',
            lastName: r.lastName || '',
            phone: r.phone || null,
            role_name: r.role_name || '',
            role_short: r.role_short || '',
            role_tier: r.role_tier,
        });
    }
    return byLocation;
}

/**
 * The neighbours of a person's seats (3.11.0, TODO #5), for crews with
 * neighbouring contacts on schedules (scheduler_categories.page_neighbour_contacts):
 *   with    the others seated at the same location on the same shift, members
 *           only (leaders have their own rows on the pages)
 *   before  everyone seated at the same location in the shift (same crew,
 *           same day) that ends exactly when this one starts
 *   after   everyone seated there in the shift that starts when this one ends
 * The person themself is left out. A phone is given only when that person
 * shares it (volunteer_in.share_phone_with_neighbours) or sits in a lead /
 * assistant seat. Assignments whose crew has the switch off are not in the map.
 *
 * @param {number[]} assignmentIds  schedule_assignments ids (the person's seats)
 * @param {number} volunteerId      The person the schedule belongs to
 * @returns {Promise<Map<number, { has_prev: boolean, has_next: boolean,
 *   before: object[], with: object[], after: object[] }>>}
 *   Keyed by schedule_assignment_id; people as lib/scheduleNeighbours.js
 *   NeighbourPerson.
 */
export async function getNeighbourContacts(assignmentIds, volunteerId) {
    /** @type {Map<number, { has_prev: boolean, has_next: boolean, before: object[], with: object[], after: object[] }>} */
    const byAssignment = new Map();
    const ids = [...new Set(assignmentIds.filter((n) => Number.isInteger(n)))];
    if (ids.length === 0) return byAssignment;

    const result = await exec(
        `;WITH seats AS (
             SELECT sa.id AS sa_id, px.prev_sa_id, nx.next_sa_id
             FROM dbo.schedule_assignments sa
             JOIN dbo.shifts sh               ON sh.id = sa.shift_id
             JOIN dbo.sessions sess           ON sess.id = sh.session_id
             JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
                                             AND sc.page_neighbour_contacts = 1
             ${neighbourAssignmentApplySql('prev', 'px')}
             ${neighbourAssignmentApplySql('next', 'nx')}
             WHERE sa.id IN (SELECT CAST([value] AS INT) FROM OPENJSON(@ids))
         ),
         people AS (
             -- One row per seat with no person, so a seat nobody else is near
             -- still reports has_prev / has_next (the first / last-shift lines).
             SELECT s.sa_id, CAST(NULL AS NVARCHAR(10)) AS kind, CAST(NULL AS INT) AS from_sa FROM seats s
             UNION ALL
             SELECT s.sa_id, N'with', s.sa_id FROM seats s
             UNION ALL
             SELECT s.sa_id, N'before', s.prev_sa_id FROM seats s WHERE s.prev_sa_id IS NOT NULL
             UNION ALL
             SELECT s.sa_id, N'after', s.next_sa_id FROM seats s WHERE s.next_sa_id IS NOT NULL
         )
         SELECT s.sa_id,
                CASE WHEN s.prev_sa_id IS NULL THEN 0 ELSE 1 END AS has_prev,
                CASE WHEN s.next_sa_id IS NULL THEN 0 ELSE 1 END AS has_next,
                p.kind, ns.volunteer_id, nv.firstName, nv.lastName,
                ${sharedPhoneSql('nv', 'nr')} AS phone,
                nr.short_label AS role_short, nr.tier AS role_tier
         FROM seats s
         JOIN people p                          ON p.sa_id = s.sa_id
         LEFT JOIN dbo.shift_slot_assignments ns ON ns.schedule_assignment_id = p.from_sa
                                                AND ns.volunteer_id <> @vol
         LEFT JOIN dbo.crew_roles nr            ON nr.id = ns.role_id
         LEFT JOIN dbo.volunteer_in nv          ON nv.id = ns.volunteer_id
         WHERE p.kind IS NULL
            OR (ns.volunteer_id IS NOT NULL
                AND NOT (p.kind = N'with' AND ISNULL(nr.tier, 'member') IN ('lead', 'assistant')))
         ORDER BY s.sa_id, p.kind, ${roleTierRankSql('nr')}, nv.lastName, nv.firstName;`,
        (req) => {
            req.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids));
            req.input('vol', sql.Int, volunteerId);
        },
    );

    for (const r of result.recordset || []) {
        if (!byAssignment.has(r.sa_id)) {
            byAssignment.set(r.sa_id, {
                has_prev: r.has_prev === 1,
                has_next: r.has_next === 1,
                before: [],
                with: [],
                after: [],
            });
        }
        if (!r.kind || r.volunteer_id == null) continue;
        byAssignment.get(r.sa_id)[r.kind].push({
            volunteer_id: r.volunteer_id,
            firstName: r.firstName || '',
            lastName: r.lastName || '',
            phone: r.phone || null,
            role_short: r.role_short || null,
            role_tier: r.role_tier || null,
        });
    }
    return byAssignment;
}

/**
 * The neighbour groups to show under each of a person's seats (3.11.0):
 * getNeighbourContacts() worded with the department's "Schedule pages"
 * custom messages (lib/scheduleNeighbours.js). Seats on crews without
 * neighbouring contacts on schedules get none. Never throws: on a failed
 * read (e.g. schedule_neighbour_contacts.sql not run) the schedules show as
 * before.
 *
 * @param {Array<{ assignment_id: number, category_id: number|null,
 *   location_name?: string|null, dept_name?: string|null,
 *   start_time?: string|null, end_time?: string|null }>} seats
 * @param {number} volunteerId
 * @returns {Promise<Map<number, import('./scheduleNeighbours.js').NeighbourGroup[]>>}
 *   Keyed by assignment_id
 */
async function neighbourGroupsForSeats(seats, volunteerId) {
    /** @type {Map<number, any[]>} */
    const out = new Map();
    try {
        const raw = await getNeighbourContacts(seats.map((s) => s.assignment_id), volunteerId);
        if (raw.size === 0) return out;
        const templates = await getCustomMessages();
        for (const seat of seats) {
            const groups = neighbourGroups(raw.get(seat.assignment_id), templates, seat);
            if (groups.length) out.set(seat.assignment_id, groups);
        }
    } catch (err) {
        logError(`Neighbouring contacts read failed (schedules shown without them): ${err.message}`);
    }
    return out;
}

/**
 * SQL for a shift whose crew changed (3.4.0): role rows of another crew's
 * roles on the locations matching `scope` move to the shift's crew's role
 * of the same tier (its default, defaultRoleIdSql()), adding their numbers
 * to that role's row; people in those seats move to the new role at
 * temporary seat numbers past any Max, so reconcileSlotsSql() — run next —
 * puts them in an empty seat of that role, or another open seat, or the
 * pool. With no role of that tier the row goes, and its people are left to
 * reconcileSlotsSql().
 *
 * @param {string} scope  e.g. "sa.shift_id = @id".
 * @returns {string}
 */
function remapRoleSlotsToCrewSql(scope) {
    return `
        DECLARE @roleRemap TABLE (sa_id INT, old_role INT, new_role INT NULL);
        INSERT INTO @roleRemap (sa_id, old_role, new_role)
        SELECT rs.schedule_assignment_id, rs.role_id,
               CASE r.tier
                   WHEN 'lead'      THEN ${defaultRoleIdSql('lead', 'sh.category_id', 'sa.department_id')}
                   WHEN 'assistant' THEN ${defaultRoleIdSql('assistant', 'sh.category_id', 'sa.department_id')}
                   ELSE ${defaultRoleIdSql('member', 'sh.category_id', 'sa.department_id')}
               END
        FROM dbo.shift_role_slots rs
        JOIN dbo.crew_roles r            ON r.id  = rs.role_id
        JOIN dbo.schedule_assignments sa ON sa.id = rs.schedule_assignment_id
        JOIN dbo.shifts sh               ON sh.id = sa.shift_id
        WHERE (${scope})
          AND r.category_id IS NOT NULL
          AND (sh.category_id IS NULL OR r.category_id <> sh.category_id);

        WITH mv AS (
            SELECT ssa.id, m.new_role,
                   ROW_NUMBER() OVER (PARTITION BY ssa.schedule_assignment_id, m.new_role
                                      ORDER BY ssa.slot_index, ssa.id) AS rn
            FROM dbo.shift_slot_assignments ssa
            JOIN @roleRemap m ON m.sa_id = ssa.schedule_assignment_id AND m.old_role = ssa.role_id
            WHERE m.new_role IS NOT NULL)
        UPDATE ssa
        SET    role_id    = mv.new_role,
               slot_index = 100000 + mv.rn
        FROM   dbo.shift_slot_assignments ssa
        JOIN   mv ON mv.id = ssa.id;

        MERGE dbo.shift_role_slots AS t
        USING (
            SELECT m.sa_id, m.new_role, MAX(rs.department_id) AS department_id,
                   SUM(rs.min_count) AS mn, SUM(rs.target_count) AS tg, SUM(rs.max_count) AS mx
            FROM @roleRemap m
            JOIN dbo.shift_role_slots rs ON rs.schedule_assignment_id = m.sa_id AND rs.role_id = m.old_role
            WHERE m.new_role IS NOT NULL
            GROUP BY m.sa_id, m.new_role
        ) AS s
        ON t.schedule_assignment_id = s.sa_id AND t.role_id = s.new_role
        WHEN MATCHED THEN
            UPDATE SET min_count    = t.min_count + s.mn,
                       target_count = t.target_count + s.tg,
                       max_count    = t.max_count + s.mx
        WHEN NOT MATCHED BY TARGET THEN
            INSERT (schedule_assignment_id, role_id, department_id, min_count, target_count, max_count)
            VALUES (s.sa_id, s.new_role, s.department_id, s.mn, s.tg, s.mx);

        DELETE rs
        FROM dbo.shift_role_slots rs
        JOIN @roleRemap m ON m.sa_id = rs.schedule_assignment_id AND m.old_role = rs.role_id;
    `;
}

/**
 * SQL that sets the role rows of location @saId (3.4.0) from JSON
 * parameter @roles — `[{ role_id, min, target, max }]` — when @roles is
 * not NULL; else copies them from location @copyFrom when that is not
 * NULL; else gives it the roles that have a default count — the crew's
 * own and (2026-12-04) the department-wide ones the crew hasn't marked not
 * needed (3.16.2) — each Min = Target = Max = that count. Only active roles of the shift's crew, or the department's
 * crew-less roles, are kept; numbers below 0 count as 0; Max is raised to
 * at least Target and Min (Max is the number of seats drawn); a 0 / 0 / 0
 * row is dropped. Rows of roles not listed are removed.
 *
 * @returns {string}
 */
function replaceRoleSlotsSql() {
    return `
        DECLARE @roleRows TABLE (role_id INT PRIMARY KEY, mn INT, tg INT, mx INT);
        IF @roles IS NOT NULL
            INSERT INTO @roleRows (role_id, mn, tg, mx)
            SELECT j.role_id, MAX(ISNULL(j.mn, 0)), MAX(ISNULL(j.tg, 0)), MAX(ISNULL(j.mx, 0))
            FROM OPENJSON(@roles) WITH (role_id INT '$.role_id', mn INT '$.min', tg INT '$.target', mx INT '$.max') j
            GROUP BY j.role_id;
        ELSE IF @copyFrom IS NOT NULL
            INSERT INTO @roleRows (role_id, mn, tg, mx)
            SELECT rs.role_id, rs.min_count, rs.target_count, rs.max_count
            FROM dbo.shift_role_slots rs
            WHERE rs.schedule_assignment_id = @copyFrom;
        ELSE
            INSERT INTO @roleRows (role_id, mn, tg, mx)
            SELECT r.id, r.default_count, r.default_count, r.default_count
            FROM dbo.schedule_assignments sa
            JOIN dbo.shifts sh     ON sh.id = sa.shift_id
            JOIN dbo.crew_roles r  ON r.active = 1 AND r.deleted_at IS NULL
                                  AND (r.category_id = sh.category_id
                                       OR (r.category_id IS NULL AND r.department_id = sa.department_id
                                           AND NOT EXISTS (SELECT 1 FROM dbo.crew_role_overrides nn
                                                           WHERE nn.role_id = r.id AND nn.category_id = sh.category_id
                                                             AND nn.not_needed = 1)))
            WHERE sa.id = @saId AND r.default_count > 0;

        DELETE rr FROM @roleRows rr
        WHERE NOT EXISTS (
            SELECT 1
            FROM dbo.schedule_assignments sa
            JOIN dbo.shifts sh    ON sh.id = sa.shift_id
            JOIN dbo.crew_roles r ON r.id = rr.role_id AND r.active = 1 AND r.deleted_at IS NULL
            WHERE sa.id = @saId
              AND (r.category_id = sh.category_id
                   OR (r.category_id IS NULL AND r.department_id = sa.department_id)));

        UPDATE @roleRows
        SET mn = CASE WHEN mn < 0 THEN 0 ELSE mn END,
            tg = CASE WHEN tg < 0 THEN 0 ELSE tg END,
            mx = CASE WHEN mx < 0 THEN 0 ELSE mx END;
        UPDATE @roleRows SET mx = (SELECT MAX(v) FROM (VALUES (mn), (tg), (mx)) t(v));
        DELETE FROM @roleRows WHERE mx = 0;

        DELETE rs FROM dbo.shift_role_slots rs
        WHERE rs.schedule_assignment_id = @saId
          AND rs.role_id NOT IN (SELECT role_id FROM @roleRows);

        MERGE dbo.shift_role_slots AS t
        USING (SELECT rr.role_id, rr.mn, rr.tg, rr.mx, sa.department_id
               FROM @roleRows rr
               JOIN dbo.schedule_assignments sa ON sa.id = @saId) AS s
        ON t.schedule_assignment_id = @saId AND t.role_id = s.role_id
        WHEN MATCHED THEN
            UPDATE SET min_count = s.mn, target_count = s.tg, max_count = s.mx
        WHEN NOT MATCHED BY TARGET THEN
            INSERT (schedule_assignment_id, role_id, department_id, min_count, target_count, max_count)
            VALUES (@saId, s.role_id, s.department_id, s.mn, s.tg, s.mx);
    `;
}

/**
 * A location's role rows as JSON for replaceRoleSlotsSql()'s @roles, or
 * null when `roles` isn't an array (then nothing is replaced from it).
 *
 * @param {Array<{ role_id?: unknown, min?: unknown, target?: unknown, max?: unknown }>|undefined|null} roles
 * @returns {string|null}
 */
function roleRowsJson(roles) {
    if (!Array.isArray(roles)) return null;
    /** @param {unknown} v @returns {number} */
    const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? 0 : Math.max(0, Math.trunc(Number(v))));
    return JSON.stringify(roles
        .filter((r) => Number.isInteger(Number(r?.role_id)) && Number(r.role_id) > 0)
        .map((r) => ({ role_id: Number(r.role_id), min: num(r.min), target: num(r.target), max: num(r.max) })));
}

/**
 * Selects @slotReport (filled by reconcileSlotsSql()) with names for the
 * people, day, shift and location.
 * @type {string}
 */
const SLOT_REPORT_SELECT_SQL = `
    SELECT r.action, r.volunteer_id,
           CONCAT(v.firstName, N' ', v.lastName) AS volunteer_name,
           cd.label AS day_label, sh2.label AS shift_label, lt.name AS location_name,
           fr.name AS from_role, r.from_index, r.to_index
    FROM @slotReport r
    LEFT JOIN dbo.crew_roles fr           ON fr.id = r.from_role_id
    LEFT JOIN dbo.volunteer_in v          ON v.id = r.volunteer_id
    LEFT JOIN dbo.convention_days cd      ON cd.id = r.convention_day_id
    LEFT JOIN dbo.schedule_assignments s2 ON s2.id = r.schedule_assignment_id
    LEFT JOIN dbo.shifts sh2              ON sh2.id = s2.shift_id
    LEFT JOIN dbo.locations_tasks lt      ON lt.id = s2.location_task_id
    ORDER BY cd.convention_date, sh2.start_time, lt.name, volunteer_name;
`;

/**
 * @typedef {object} DisplacedPerson
 * @property {number} volunteerId
 * @property {string} name
 * @property {string} day       Convention day label.
 * @property {string} shift     Shift label.
 * @property {string} location  Location / task name.
 * @property {string} fromRole  Name of the crew role whose seat they were in.
 * @property {number} fromIndex Seat index they were in.
 * @property {number|null} toIndex  Seat they moved to (moved only).
 */

/**
 * @typedef {object} SlotChanges
 * @property {boolean} updated            The row existed and was updated (or would be, in a preview).
 * @property {boolean} preview            Nothing was saved.
 * @property {DisplacedPerson[]} moved    Moved into an empty slot on the same location.
 * @property {DisplacedPerson[]} returned Sent back to the Scheduler pool.
 */

/**
 * Turn the result of an update + reconcile batch into SlotChanges.
 *
 * @param {import("mssql").IResult<any>} result
 * @param {boolean} preview
 * @returns {SlotChanges}
 */
function slotChangesFromResult(result, preview) {
    const sets = result.recordsets || [];
    const updatedRow = sets.find((s) => s?.[0] && 'updated' in s[0])?.[0];
    const report = sets.find((s) => s?.columns && 'action' in s.columns) || [];
    /** @param {any} r @returns {DisplacedPerson} */
    const person = (r) => ({
        volunteerId: r.volunteer_id,
        name: r.volunteer_name || `Volunteer ${r.volunteer_id}`,
        day: r.day_label || '',
        shift: r.shift_label || '',
        location: r.location_name || '',
        fromRole: r.from_role || '',
        fromIndex: r.from_index,
        toIndex: r.to_index ?? null,
    });
    return {
        updated: Number(updatedRow?.updated ?? 0) > 0,
        preview,
        moved: report.filter((r) => r.action === 'moved').map(person),
        returned: report.filter((r) => r.action === 'returned').map(person),
    };
}

/**
 * Update a shift, then bring its Scheduler slot assignments in line with
 * the slots the grid now draws (3.1.0, TODO #11; replaces the old prune,
 * which compared against shifts.volunteer_need and ignored the Keyman
 * slots). People who no longer fit move into an empty volunteer slot on
 * the same location, or go back to the Scheduler pool.
 *
 * 3.4.0: seats are the locations' role rows, edited per location. When the
 * shift's crew changes, role rows
 * of the old crew's roles move to the new crew's role of the same tier
 * (remapRoleSlotsToCrewSql()); then seats are reconciled by role.
 *
 * With `preview` the whole thing runs in a transaction that is rolled back:
 * nothing is saved, and the result says who would be moved or returned.
 *
 * `double_booking_category_ids` (other crews) and `allow_same_crew` replace
 * the crews this shift may overlap with in the Scheduler (3.1.0); leave the
 * list undefined to keep them as they are.
 *
 * @param {number} id
 * @param {{category_id?:number|null, label:string, start_time:string,
 *   end_time:string, notes?:string|null,
 *   sms_code?:string|null, invitable?:boolean, is_meeting?:boolean,
 *   double_booking_category_ids?:number[], allow_same_crew?:boolean}} data
 * @param {{ preview?: boolean }} [options]
 * @returns {Promise<SlotChanges>}
 */
export async function updateShift(id, data, options = {}) {
    const preview = options.preview === true;
    const result = await exec(
        `
        SET XACT_ABORT ON;
        BEGIN TRANSACTION;

        UPDATE dbo.shifts
        SET category_id     = @categoryId,
            label           = @label,
            start_time      = @start_time,
            end_time        = @end_time,
            notes           = @notes,
            sms_code        = @smsCode,
            invitable       = @invitable,
            is_meeting      = @isMeeting
        WHERE id = @id;
        DECLARE @updated INT = @@ROWCOUNT;

        ${saveDoubleBookingSql('@id')}

        ${remapRoleSlotsToCrewSql('sa.shift_id = @id')}

        ${reconcileSlotsSql('sa.shift_id = @id')}

        IF @preview = 1 BEGIN ROLLBACK TRANSACTION; END ELSE BEGIN COMMIT TRANSACTION; END

        SELECT @updated AS updated;
        ${SLOT_REPORT_SELECT_SQL}
        `,
        (req) => {
            req.input('id', sql.Int, id);
            req.input('categoryId', sql.Int, data.category_id ?? null);
            req.input('label', sql.NVarChar(50), data.label.trim());
            req.input('start_time', sql.NVarChar(8), data.start_time);
            req.input('end_time', sql.NVarChar(8), data.end_time);
            req.input('notes', sql.NVarChar(500), data.notes?.trim() || null);
            req.input('smsCode', sql.NVarChar(8), data.sms_code?.trim() || null);
            req.input('invitable', sql.Bit, data.invitable ? 1 : 0);
            req.input('isMeeting', sql.Bit, data.is_meeting ? 1 : 0);
            req.input('doubleBooking', sql.NVarChar(sql.MAX),
                doubleBookingJson(data.double_booking_category_ids));
            req.input('sameCrew', sql.Bit, data.allow_same_crew ? 1 : 0);
            req.input('preview', sql.Bit, preview ? 1 : 0);
        },
    );
    return slotChangesFromResult(result, preview);
}

/**
 * Generate a shift SMS reply code from convention date, department, and
 * a sequence number that disambiguates multiple shifts in the same group.
 *
 * Crew format:    [DAY 2][DEPT 2][n]  e.g. "FRLG1", "SASC2"
 * Meeting format: [DAY 2]MT[n]        e.g. "FRMT1", "SAMT2"
 *
 * Department map (matches dbo.scheduler_categories.dept_key values):
 *   lots_and_garages → LG   security      → SC   desk          → DK
 *   signs            → SN   mobile_support → MS   dropoff_pickup → DO
 *   unknown/null     → XX
 *
 * @param {string|Date} conventionDate - YYYY-MM-DD string or Date
 * @param {string|null} deptKey        - scheduler_categories.dept_key (null for meetings)
 * @param {number}      sequenceNumber - 1-based position within the group
 * @param {boolean}     [isMeeting]    - Forces MT dept code; ignores deptKey
 * @returns {string} Uppercase code, e.g. "FRLG1", "FRMT1"
 */
export function generateShiftCode(conventionDate, deptKey, sequenceNumber, isMeeting = false) {
    const DAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    const d = new Date(
        typeof conventionDate === 'string'
            ? conventionDate + 'T12:00:00Z'
            : conventionDate,
    );
    const dayCode = DAY[d.getUTCDay()] ?? 'XX';

    let deptCode;
    if (isMeeting) {
        deptCode = 'MT';
    } else {
        const dept = (deptKey || '').toLowerCase().replace(/[_\s-]/g, '');
        if (dept.includes('lot') || dept.includes('garage')) deptCode = 'LG';
        else if (dept.includes('security')) deptCode = 'SC';
        else if (dept.includes('desk')) deptCode = 'DK';
        else if (dept.includes('sign')) deptCode = 'SN';
        else if (dept.includes('mobile')) deptCode = 'MS';
        else if (dept.includes('drop') || dept.includes('pick')) deptCode = 'DO';
        else deptCode = 'XX';
    }

    return (dayCode + deptCode + String(sequenceNumber)).toUpperCase();
}

/**
 * Delete a shift and ALL its child data, in one transaction (3.8.2:
 * deleteShiftsSql() — seats, alert log, attendance, invitations, Schedule
 * Analysis findings, locations; campaigns sent for it are kept and
 * unlinked).
 *
 * @param {number} id - Shift primary key.
 * @returns {Promise<boolean>} True if the shift row was deleted.
 */
export async function deleteShift(id) {
    const result = await exec(`
        SET XACT_ABORT ON;
        BEGIN TRANSACTION;

        ${deleteShiftsSql('sh.id = @id')}

        COMMIT TRANSACTION;
        SELECT @shiftsDeleted AS deleted;
    `, (req) => { req.input('id', sql.Int, id); });

    return Number(result.recordset?.[0]?.deleted ?? 0) > 0;
}

// ============================================================
// Schedule Assignments (shift → location/task)
// ============================================================

/**
 * Fetch all schedule assignments for a shift, with location/task name joined
 * in and (3.4.0) each location's role rows, leads first.
 * @param {number} shiftId
 * @returns {Promise<Array<{id:number, shift_id:number, location_task_id:number,
 *   location_task_name:string, location_task_type:string, notes:string|null,
 *   roles: Array<{ role_id:number, name:string, short_label:string, tier:string,
 *                  min:number, target:number, max:number }>}>>}
 */
export async function getScheduleAssignments(shiftId) {
    const result = await exec(
        `
        SELECT
            sa.id, sa.shift_id, sa.location_task_id,
            lt.name AS location_task_name,
            lt.type AS location_task_type,
            sa.notes
        FROM dbo.schedule_assignments sa
        JOIN dbo.locations_tasks lt ON lt.id = sa.location_task_id
        WHERE sa.shift_id = @shiftId
        ORDER BY lt.type DESC, lt.name;

        SELECT rs.schedule_assignment_id, rs.role_id, r.name, r.short_label, r.tier,
               rs.min_count, rs.target_count, rs.max_count
        FROM dbo.shift_role_slots rs
        JOIN dbo.crew_roles r            ON r.id  = rs.role_id
        JOIN dbo.schedule_assignments sa ON sa.id = rs.schedule_assignment_id
        WHERE sa.shift_id = @shiftId
        ORDER BY ${roleTierRankSql('r')}, CASE WHEN r.category_id IS NULL THEN 1 ELSE 0 END, r.sort_order, r.id;
    `,
        (req) => {
            req.input("shiftId", sql.Int, shiftId);
        },
    );
    const [rows = [], roleRows = []] = result.recordsets || [];
    return rows.map((a) => ({
        ...a,
        roles: roleRows
            .filter((r) => r.schedule_assignment_id === a.id)
            .map((r) => ({
                role_id: r.role_id,
                name: r.name || '',
                short_label: r.short_label || '',
                tier: r.tier,
                min: Number(r.min_count) || 0,
                target: Number(r.target_count) || 0,
                max: Number(r.max_count) || 0,
            })),
    }));
}

/**
 * Add a location/task to a shift, with its seats (3.4.0): role rows from
 * `roles` (`[{ role_id, min, target, max }]`, what Timelines sends), or a
 * copy of location `copy_roles_from`'s (Copy Day), or else the crew's roles
 * that have a default count (replaceRoleSlotsSql()).
 * @param {{shift_id:number, location_task_id:number, notes?:string|null,
 *   roles?: Array<{ role_id:number, min?:number, target?:number, max?:number }>,
 *   copy_roles_from?: number|null}} data
 * @returns {Promise<number>}
 * @throws {Error} with `code` 'location_already_on_shift' when the location
 *   is already on the shift (3.5.0: a second copy drew on top of the first in
 *   the Scheduler, and the same person could be placed in both).
 */
export async function createScheduleAssignment(data) {
    let result;
    try {
        result = await exec(
        `
        SET XACT_ABORT ON;
        BEGIN TRANSACTION;

        IF EXISTS (SELECT 1 FROM dbo.schedule_assignments WITH (UPDLOCK, HOLDLOCK)
                   WHERE shift_id = @shiftId AND location_task_id = @locationTaskId)
            THROW 50421, N'location_already_on_shift', 1;

        DECLARE @ins TABLE (id INT);
        INSERT INTO dbo.schedule_assignments (shift_id, location_task_id, notes)
        OUTPUT INSERTED.id INTO @ins
        VALUES (@shiftId, @locationTaskId, @notes);
        DECLARE @saId INT = (SELECT TOP 1 id FROM @ins);

        ${replaceRoleSlotsSql()}

        COMMIT TRANSACTION;
        SELECT @saId AS id;
    `,
        (req) => {
            req.input("shiftId", sql.Int, data.shift_id);
            req.input("locationTaskId", sql.Int, data.location_task_id);
            req.input("notes", sql.NVarChar(500), data.notes?.trim() || null);
            req.input("roles", sql.NVarChar(sql.MAX), roleRowsJson(data.roles));
            req.input("copyFrom", sql.Int, Number.isInteger(data.copy_roles_from) ? data.copy_roles_from : null);
        },
        );
    } catch (err) {
        if (err?.number === 50421 || err?.originalError?.info?.number === 50421) {
            const dup = new Error("That location is already on this shift.");
            dup.code = "location_already_on_shift";
            throw dup;
        }
        throw err;
    }
    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error("INSERT schedule_assignments did not return id.");
    return id;
}

/**
 * Update a location on a shift (3.4.0): its seats — role rows from `roles`
 * (`[{ role_id, min, target, max }]`; roles left out are removed; leave
 * `roles` out to keep them) — and notes. Then the Scheduler's seats are
 * brought in line (reconcileSlotsSql(): people who no longer fit move to an
 * empty seat of the same role, or an open seat, or go back to the pool).
 * The location itself is not editable — delete and recreate for that.
 *
 * With `preview` the whole thing runs in a transaction that is rolled back:
 * nothing is saved, and the result says who would be moved or returned.
 *
 * @param {number} id
 * @param {{ roles?: Array<{ role_id:number, min?:number, target?:number, max?:number }>,
 *           notes?: string|null }} data
 * @param {{ preview?: boolean }} [options]
 * @returns {Promise<SlotChanges>}
 */
export async function updateScheduleAssignment(id, data, options = {}) {
    const preview = options.preview === true;
    const result = await exec(
        `
        SET XACT_ABORT ON;
        BEGIN TRANSACTION;

        UPDATE dbo.schedule_assignments
        SET notes = @notes
        WHERE id = @saId;
        DECLARE @updated INT = @@ROWCOUNT;

        IF @updated > 0 AND @roles IS NOT NULL
        BEGIN
            ${replaceRoleSlotsSql()}
        END

        ${reconcileSlotsSql('sa.id = @saId')}

        IF @preview = 1 BEGIN ROLLBACK TRANSACTION; END ELSE BEGIN COMMIT TRANSACTION; END

        SELECT @updated AS updated;
        ${SLOT_REPORT_SELECT_SQL}
        `,
        (req) => {
            req.input("saId", sql.Int, id);
            req.input("notes", sql.NVarChar(500), data.notes?.trim() || null);
            req.input("roles", sql.NVarChar(sql.MAX), roleRowsJson(data.roles));
            req.input("copyFrom", sql.Int, null);
            req.input("preview", sql.Bit, preview ? 1 : 0);
        },
    );
    return slotChangesFromResult(result, preview);
}

/**
 * Remove a schedule assignment.
 * @param {number} id
 * @returns {Promise<boolean>}
 */
export async function deleteScheduleAssignment(id) {
    const result = await exec(
        `
        DELETE FROM dbo.schedule_assignments WHERE id = @id;
    `,
        (req) => {
            req.input("id", sql.Int, id);
        },
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

// ═══════════════════════════════════════════════════════════════
// SHIFT RENDEZVOUS POINTS
// ═══════════════════════════════════════════════════════════════

/**
 * Get the rendezvous point for a single schedule assignment.
 *
 * @param {number} scheduleAssignmentId
 * @returns {Promise<object|null>}
 */
export async function getShiftRendezvous(scheduleAssignmentId) {
    const result = await exec(`
        SELECT
            rp.id, rp.schedule_assignment_id, rp.description,
            rp.address, rp.latitude, rp.longitude,
            rp.floor_number, rp.photo_blob_name,
            rp.created_by, rp.updated_by,
            rp.created_at, rp.updated_at,
            sa.shift_id,
            sa.location_task_id,
            lt.name AS location_name
        FROM dbo.shift_rendezvous_points rp
        JOIN dbo.schedule_assignments    sa ON sa.id = rp.schedule_assignment_id
        JOIN dbo.locations_tasks         lt ON lt.id = sa.location_task_id
        WHERE rp.schedule_assignment_id = @saId;
    `, (req) => {
        req.input('saId', sql.Int, scheduleAssignmentId);
    });
    return result.recordset?.[0] || null;
}

/**
 * Batch-fetch all rendezvous points for a convention day.
 * Used by the scheduler preload and the landing page.
 *
 * @param {number} dayId  convention_days.id
 * @returns {Promise<Array<object>>}
 */
export async function getRendezvousForDay(dayId) {
    const result = await exec(`
        SELECT
            rp.id, rp.schedule_assignment_id, rp.description,
            rp.address, rp.latitude, rp.longitude,
            rp.floor_number, rp.photo_blob_name,
            rp.created_by, rp.updated_by,
            rp.created_at, rp.updated_at,
            sa.shift_id,
            sa.location_task_id,
            lt.name  AS location_name,
            sh.label AS shift_label,
            sh.start_time,
            sh.end_time,
            sc.name  AS event_type_name,
            sc.color AS event_type_color
        FROM dbo.shift_rendezvous_points rp
        JOIN dbo.schedule_assignments    sa   ON sa.id  = rp.schedule_assignment_id
        JOIN dbo.locations_tasks         lt   ON lt.id  = sa.location_task_id
        JOIN dbo.shifts                  sh   ON sh.id  = sa.shift_id
        JOIN dbo.sessions               sess ON sess.id = sh.session_id
        LEFT JOIN dbo.scheduler_categories sc ON sc.id  = sh.category_id
        WHERE sess.convention_day_id = @dayId
        ORDER BY sh.start_time, sc.name, lt.name;
    `, (req) => {
        req.input('dayId', sql.Int, dayId);
    });
    return result.recordset || [];
}

/**
 * Every crew shift assignment (shift + location) on a convention day, with
 * its meet-up point when it has one, for the Rendezvous Points page: cards
 * marked set or missing, and the "No meet-up point yet" filter. Meeting
 * shifts are left out (they have no meet-up points).
 *
 * @param {number} dayId
 * @returns {Promise<Array<{
 *   schedule_assignment_id: number, shift_id: number, location_task_id: number|null,
 *   location_name: string|null, shift_label: string, start_time: Date|string,
 *   end_time: Date|string, event_type_name: string|null, event_type_color: string|null,
 *   id: number|null, description: string|null, address: string|null,
 *   floor_number: string|null, photo_blob_name: string|null, has_rv: boolean,
 * }>>}  id and the meet-up fields are null when the assignment has no point.
 */
export async function getRendezvousAssignmentsForDay(dayId) {
    const result = await exec(`
        SELECT
            sa.id               AS schedule_assignment_id,
            sa.shift_id,
            sa.location_task_id,
            lt.name             AS location_name,
            sh.label            AS shift_label,
            sh.start_time,
            sh.end_time,
            sc.name             AS event_type_name,
            sc.color            AS event_type_color,
            rp.id,
            rp.description,
            rp.address,
            rp.floor_number,
            rp.photo_blob_name,
            CAST(CASE WHEN rp.id IS NULL THEN 0 ELSE 1 END AS BIT) AS has_rv
        FROM dbo.schedule_assignments    sa
        JOIN dbo.shifts                  sh   ON sh.id  = sa.shift_id
        JOIN dbo.sessions               sess ON sess.id = sh.session_id
        LEFT JOIN dbo.locations_tasks    lt   ON lt.id  = sa.location_task_id
        LEFT JOIN dbo.scheduler_categories sc ON sc.id  = sh.category_id
        LEFT JOIN dbo.shift_rendezvous_points rp ON rp.schedule_assignment_id = sa.id
        WHERE sess.convention_day_id = @dayId
          AND sh.is_meeting = 0
        ORDER BY sh.start_time, sc.name, lt.name;
    `, (req) => {
        req.input('dayId', sql.Int, dayId);
    });
    return result.recordset || [];
}

/**
 * Crew shifts on a convention day that have no location yet (no schedule
 * assignment), so they cannot have a meet-up point. Shown as a note on the
 * Rendezvous Points page. Meeting shifts are left out.
 *
 * @param {number} dayId
 * @returns {Promise<Array<{ shift_id: number, shift_label: string,
 *                           start_time: Date|string, event_type_name: string|null }>>}
 */
export async function getShiftsWithoutLocationForDay(dayId) {
    const result = await exec(`
        SELECT sh.id AS shift_id, sh.label AS shift_label, sh.start_time,
               sc.name AS event_type_name
        FROM dbo.shifts                  sh
        JOIN dbo.sessions               sess ON sess.id = sh.session_id
        LEFT JOIN dbo.scheduler_categories sc ON sc.id  = sh.category_id
        WHERE sess.convention_day_id = @dayId
          AND sh.is_meeting = 0
          AND NOT EXISTS (SELECT 1 FROM dbo.schedule_assignments sa WHERE sa.shift_id = sh.id)
        ORDER BY sh.start_time, sc.name, sh.label;
    `, (req) => {
        req.input('dayId', sql.Int, dayId);
    });
    return result.recordset || [];
}

/**
 * Create a rendezvous point for a schedule assignment.
 * Fails if one already exists (UNIQUE constraint).
 *
 * @param {{
 *   schedule_assignment_id: number,
 *   description?:           string|null,
 *   address?:               string|null,
 *   latitude?:              number|null,
 *   longitude?:             number|null,
 *   floor_number?:          string|null,
 *   photo_blob_name?:       string|null,
 *   created_by:             number,
 * }} data
 * @returns {Promise<number>}  New record id.
 */
export async function createShiftRendezvous(data) {
    const result = await exec(`
        INSERT INTO dbo.shift_rendezvous_points
            (schedule_assignment_id, description, address,
             latitude, longitude, floor_number, photo_blob_name,
             created_by, updated_by)
        OUTPUT INSERTED.id
        VALUES
            (@saId, @description, @address,
             @latitude, @longitude, @floorNumber, @photoBlobName,
             @createdBy, @createdBy);
    `, (req) => {
        req.input('saId', sql.Int, data.schedule_assignment_id);
        req.input('description', sql.NVarChar(500), data.description?.trim() || null);
        req.input('address', sql.NVarChar(500), data.address?.trim() || null);
        req.input('latitude', sql.Float, data.latitude != null ? Number(data.latitude) : null);
        req.input('longitude', sql.Float, data.longitude != null ? Number(data.longitude) : null);
        req.input('floorNumber', sql.NVarChar(20), data.floor_number?.trim() || null);
        req.input('photoBlobName', sql.NVarChar(255), data.photo_blob_name || null);
        req.input('createdBy', sql.Int, data.created_by);
    });
    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error('INSERT shift_rendezvous_points did not return id.');
    return id;
}

/**
 * Update a rendezvous point. Any field set to null clears that value
 * (KEYMAN can clear individual fields without deleting the record).
 *
 * @param {number} id
 * @param {{
 *   description?:     string|null,
 *   address?:         string|null,
 *   latitude?:        number|null,
 *   longitude?:       number|null,
 *   floor_number?:    string|null,
 *   photo_blob_name?: string|null,
 *   updated_by:       number,
 * }} data
 * @returns {Promise<boolean>}
 */
export async function updateShiftRendezvous(id, data) {
    const result = await exec(`
        UPDATE dbo.shift_rendezvous_points
        SET description     = @description,
            address         = @address,
            latitude        = @latitude,
            longitude       = @longitude,
            floor_number    = @floorNumber,
            photo_blob_name = @photoBlobName,
            updated_by      = @updatedBy,
            updated_at      = SYSUTCDATETIME()
        WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, id);
        req.input('description', sql.NVarChar(500), data.description?.trim() ?? null);
        req.input('address', sql.NVarChar(500), data.address?.trim() ?? null);
        req.input('latitude', sql.Float, data.latitude != null ? Number(data.latitude) : null);
        req.input('longitude', sql.Float, data.longitude != null ? Number(data.longitude) : null);
        req.input('floorNumber', sql.NVarChar(20), data.floor_number?.trim() ?? null);
        req.input('photoBlobName', sql.NVarChar(255), data.photo_blob_name ?? null);
        req.input('updatedBy', sql.Int, data.updated_by);
    });
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Delete a rendezvous point by id.
 *
 * @param {number} id
 * @returns {Promise<boolean>}
 */
export async function deleteShiftRendezvous(id) {
    const result = await exec(`
        DELETE FROM dbo.shift_rendezvous_points WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, id);
    });
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Get the rendezvous point by its own id (used by PUT / DELETE routes
 * that receive the RV id directly).
 *
 * @param {number} id
 * @returns {Promise<object|null>}
 */
export async function getShiftRendezvousById(id) {
    const result = await exec(`
        SELECT
            rp.id, rp.schedule_assignment_id, rp.description,
            rp.address, rp.latitude, rp.longitude,
            rp.floor_number, rp.photo_blob_name,
            rp.created_by, rp.updated_by,
            rp.created_at, rp.updated_at,
            sa.shift_id,
            sa.location_task_id,
            lt.name AS location_name
        FROM dbo.shift_rendezvous_points rp
        JOIN dbo.schedule_assignments    sa ON sa.id = rp.schedule_assignment_id
        JOIN dbo.locations_tasks         lt ON lt.id = sa.location_task_id
        WHERE rp.id = @id;
    `, (req) => {
        req.input('id', sql.Int, id);
    });
    return result.recordset?.[0] || null;
}

/**
 * Get all other schedule assignments at the same location for a given
 * year, so a rendezvous point can be copied to them. Excludes the
 * assignment the rendezvous point already belongs to. Flags whether
 * each candidate already has its own rendezvous point set.
 *
 * @param {number} locationTaskId
 * @param {number} excludeAssignmentId
 * @param {number} year
 * @returns {Promise<Array<{
 *   id:              number,
 *   shift_id:        number,
 *   shift_label:     string,
 *   start_time:      Date|string,
 *   day_label:       string,
 *   convention_date: Date|string,
 *   event_type_name: string|null,
 *   has_rendezvous:  boolean,
 * }>>}
 */
export async function getAssignmentsAtLocationForYear(locationTaskId, excludeAssignmentId, year) {
    const result = await exec(`
        SELECT
            sa.id, sa.shift_id, sh.label AS shift_label, sh.start_time,
            cd.label AS day_label, cd.convention_date,
            sc.name AS event_type_name,
            CASE WHEN rp.id IS NULL THEN 0 ELSE 1 END AS has_rendezvous
        FROM dbo.schedule_assignments sa
        JOIN dbo.shifts               sh   ON sh.id   = sa.shift_id
        JOIN dbo.sessions             sess ON sess.id = sh.session_id
        JOIN dbo.convention_days      cd   ON cd.id   = sess.convention_day_id
        LEFT JOIN dbo.scheduler_categories    sc ON sc.id = sh.category_id
        LEFT JOIN dbo.shift_rendezvous_points rp ON rp.schedule_assignment_id = sa.id
        WHERE sa.location_task_id = @locationTaskId
          AND sa.id <> @excludeId
          AND cd.year = @year
        ORDER BY cd.convention_date, sh.start_time, sh.label;
    `, (req) => {
        req.input('locationTaskId', sql.Int, locationTaskId);
        req.input('excludeId', sql.Int, excludeAssignmentId);
        req.input('year', sql.Int, year);
    });
    return result.recordset || [];
}

/**
 * Get all SMS-eligible volunteers assigned to a specific schedule assignment.
 * Used when an ad-hoc rendezvous update alert needs to be sent within
 * the T-15 window.
 *
 * @param {number} scheduleAssignmentId
 * @returns {Promise<Array<{
 *   volunteer_id:    number,
 *   firstName:       string,
 *   phone:           string,
 *   shift_id:        number,
 *   sms_code:        string|null,
 *   shift_label:     string,
 *   start_time:      Date|string,
 *   convention_date: Date|string,
 *   event_type_name: string,
 * }>>}
 */
export async function getVolunteersForRendezvousAlert(scheduleAssignmentId) {
    const result = await exec(`
        SELECT DISTINCT
            vi.id              AS volunteer_id,
            vi.firstName,
            vi.phone,
            sh.id              AS shift_id,
            sh.sms_code,
            sh.label           AS shift_label,
            sh.start_time,
            cd.convention_date,
            sc.name            AS event_type_name
        FROM dbo.shift_slot_assignments  ssa
        JOIN dbo.schedule_assignments    sa   ON sa.id  = ssa.schedule_assignment_id
        JOIN dbo.shifts                  sh   ON sh.id  = sa.shift_id
        JOIN dbo.sessions               sess ON sess.id = sh.session_id
        JOIN dbo.convention_days         cd   ON cd.id  = sess.convention_day_id
        LEFT JOIN dbo.scheduler_categories sc ON sc.id  = sh.category_id
        JOIN dbo.volunteer_in            vi   ON vi.id  = ssa.volunteer_id
        WHERE ssa.schedule_assignment_id = @saId
          AND vi.sms_shift_alerts_opt_in = 1
          AND vi.sms_opted_in            = 1
          AND vi.smsCapable              = 1
          AND vi.phone                   IS NOT NULL
        ORDER BY vi.firstName;
    `, (req) => {
        req.input('saId', sql.Int, scheduleAssignmentId);
    });
    return result.recordset || [];
}

/**
 * Fetch a full timeline for a convention day — all sessions with their
 * shifts and schedule assignments nested in, for the timelines page.
 *
 * @param {number} conventionDayId
 * @returns {Promise<Array<{
 *   session: object,
 *   shifts: Array<{ shift: object, assignments: object[] }>
 * }>>}
 */
export async function getFullDayTimeline(conventionDayId) {
    const sessions = await getSessions(conventionDayId);

    const result = await Promise.all(
        sessions.map(async (session) => {
            const shifts = await getShifts(session.id);

            const shiftRows = await Promise.all(
                shifts.map(async (shift) => {
                    const assignments = await getScheduleAssignments(shift.id);
                    return { shift, assignments };
                }),
            );

            return { session, shifts: shiftRows };
        }),
    );

    return result;
}
/**
 * Copy a convention day and all its sessions, shifts, and schedule
 * assignments to a new day. Old ids are remapped to new ids at each
 * level so FK integrity is maintained.
 *
 * Copying into a different year: Locations & Tasks are stored per year,
 * so each assignment is re-pointed at the target year's location with
 * the same name and type. Assignments whose location does not exist in
 * the target year are skipped (logged). Shift SMS codes are kept, since
 * code lookups are scoped to a year; within the same year they are left
 * blank so the copy does not duplicate the source day's codes.
 *
 * @param {number} sourceDayId - id of the day to copy from
 * @param {{
 *   year: number,
 *   label: string,
 *   convention_date: string,
 *   program_start: string,
 *   program_end: string,
 *   notes?: string|null
 * }} newDayData - data for the new day
 * @returns {Promise<number>} the new convention_day id
 */
export async function copyConventionDay(sourceDayId, newDayData) {
    /**
     * Convert a mssql TIME value (epoch-anchored Date object or ISO string)
     * to an "HH:MM:SS" string suitable for NVarChar(8) TIME inserts.
     * @param {Date|string|null} val
     * @returns {string|null}
     */
    function toTimeString(val) {
        if (!val) return null;
        const d = val instanceof Date ? val : new Date(val);
        if (isNaN(d.valueOf())) return String(val).slice(0, 8);
        const hh = String(d.getUTCHours()).padStart(2, "0");
        const mm = String(d.getUTCMinutes()).padStart(2, "0");
        const ss = String(d.getUTCSeconds()).padStart(2, "0");
        return `${hh}:${mm}:${ss}`;
    }

    // 1. Work out whether this is a cross-year copy and, if so, how
    //    source-year locations map onto target-year locations.
    const srcYearResult = await exec(
        `SELECT year FROM dbo.convention_days WHERE id = @id;`,
        (req) => { req.input('id', sql.Int, sourceDayId); },
    );
    const sourceYear = srcYearResult.recordset?.[0]?.year;
    if (sourceYear == null) throw new Error(`Convention day ${sourceDayId} not found.`);
    const targetYear = Number(newDayData.year);
    const crossYear = sourceYear !== targetYear;

    /** @type {Map<number, number>|null} source location id -> target location id */
    let locationMap = null;
    if (crossYear) {
        const [sourceLocs, targetLocs] = await Promise.all([
            getLocationsTasks(sourceYear),
            getLocationsTasks(targetYear),
        ]);
        const byKey = new Map();
        for (const loc of targetLocs) {
            const key = `${loc.type}|${loc.name}`;
            if (!byKey.has(key)) byKey.set(key, loc.id);
        }
        locationMap = new Map();
        for (const loc of sourceLocs) {
            const target = byKey.get(`${loc.type}|${loc.name}`);
            if (target) locationMap.set(loc.id, target);
        }
    }
    let skippedAssignments = 0;

    // 2. Create the new day and load source sessions in parallel
    const [newDayId, sourceSessions] = await Promise.all([
        createConventionDay(newDayData),
        getSessions(sourceDayId),
    ]);

    // 2. Process all sessions concurrently — each session's shifts are
    //    independent of every other session's shifts
    await Promise.all(
        sourceSessions.map(async (session) => {
            // 3. Create the session and load its source shifts in parallel
            const [newSessionId, sourceShifts] = await Promise.all([
                createSession({
                    convention_day_id: newDayId,
                    label: session.label,
                    session_order: session.session_order,
                    start_time: toTimeString(session.start_time),
                    end_time: toTimeString(session.end_time),
                    notes: session.notes || null,
                }),
                getShifts(session.id),
            ]);

            // 4. Process all shifts in this session concurrently
            await Promise.all(
                sourceShifts.map(async (shift) => {
                    // 5. Create the shift and load its source assignments in parallel
                    const [newShiftId, sourceAssignments] = await Promise.all([
                        createShift({
                            session_id: newSessionId,
                            category_id: shift.category_id ?? null,
                            label: shift.label,
                            start_time: toTimeString(shift.start_time),
                            end_time: toTimeString(shift.end_time),
                            notes: shift.notes || null,
                            sms_code: crossYear ? shift.sms_code || null : null,
                            is_meeting: shift.is_meeting || false,
                            double_booking_category_ids: shift.double_booking_category_ids || [],
                            allow_same_crew: !!shift.allow_same_crew,
                        }),
                        getScheduleAssignments(shift.id),
                    ]);

                    // 6. Create all assignments for this shift concurrently.
                    // A location attached twice on the source shift is copied
                    // once (3.5.0: a second copy is refused).
                    const seenLocations = new Set();
                    await Promise.all(
                        sourceAssignments.map((assignment) => {
                            const locationId = crossYear
                                ? locationMap.get(assignment.location_task_id)
                                : assignment.location_task_id;
                            if (!locationId || seenLocations.has(locationId)) {
                                skippedAssignments += 1;
                                return null;
                            }
                            seenLocations.add(locationId);
                            // Seats (3.4.0): the same roles and numbers.
                            return createScheduleAssignment({
                                shift_id: newShiftId,
                                location_task_id: locationId,
                                notes: assignment.notes || null,
                                copy_roles_from: assignment.id,
                            });
                        }),
                    );
                }),
            );
        }),
    );

    if (skippedAssignments > 0) {
        log(
            `copyConventionDay: ${skippedAssignments} assignment(s) skipped — ` +
            `their ${sourceYear} location has no match in ${targetYear}.`,
        );
    }

    return newDayId;
}

// ============================================================
// MESSAGING CENTER — Volunteers
// ============================================================

/**
 * Fetch all completed volunteers with the fields needed by the
 * Messaging Center: name, contact info, SMS capability and consent,
 * active status, gender, positions, and crew assignments for sidebar
 * filtering.
 *
 * smsOptedIn is the texting consent flag (volunteer_in.sms_opted_in),
 * cleared by STOP. Campaign sends text only volunteers who have it, the
 * same rule schedule publish uses.
 *
 * @returns {Promise<Array<{
 *   id: number,
 *   firstName: string,
 *   lastName: string,
 *   suffix: string|null,
 *   email: string|null,
 *   phone: string|null,
 *   smsCapable: boolean,
 *   smsOptedIn: boolean,
 *   sms_opted_out: boolean,
 *   active_current_year: boolean,
 *   registration_status: string,
 *   gender: string|null,
 *   positions: string,  position names, "A, B"
 *   tier: number,       highest position tier (0 = none)
 *   canLead: boolean,   holds shifts.lead
 *   crews: number[],    crews (scheduler_categories ids) in this department (3.3.0)
 *   last_year_response: 'yes'|'no'|'maybe'|'other'|'none'|'new'|null,
 *   last_year_response_text: string|null,
 * }>>}
 *
 * Last year's reply (3.2.0): when `lastYear` is given, each volunteer
 * carries their recruitment reply from that year's snapshot in
 * volunteer_year_status (taken at rollover, per department):
 * 'yes' / 'no' / 'maybe', 'other' for any other answer (the text is in
 * last_year_response_text), 'none' when they were in the department but
 * didn't reply, and 'new' when they weren't in the department that year.
 * Without `lastYear` both fields are null.
 *
 * @param {number|null} [lastYear=null] The closed year to read replies from
 *        (see getPreviousConventionYear()).
 */
export async function getVolunteersForMessaging(lastYear = null) {
    const result = await exec(`
        SELECT
            v.id,
            v.firstName,
            v.lastName,
            v.suffix,
            v.email,
            v.phone,
            v.smsCapable,
            v.sms_opted_in,
            v.sms_opted_out,
            m.active_current_year,
            v.registration_status,
            v.gender,
            ps.position_names, ps.top_tier, ps.can_lead,
            ${crewIdsSql('v.id')},
            ys.volunteer_id          AS ly_member,
            ys.recruitment_response  AS ly_response,
            ys.response_other        AS ly_response_other
        FROM dbo.volunteer_in v
        JOIN dbo.department_members m
          ON m.volunteer_id = v.id AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
        ${positionSummarySql("m")}
        LEFT JOIN dbo.volunteer_year_status ys
          ON  ys.volunteer_id  = v.id
          AND ys.year          = @lastYear
          AND ys.department_id = m.department_id
        WHERE v.registration_status = 'completed'
          -- 3.15.0: declined for this year (Recruits) — on no list. Someone
          -- who only said No stays, so they can be asked again.
          AND NOT EXISTS (
              SELECT 1 FROM dbo.volunteer_requests r
              WHERE  r.volunteer_id  = v.id
                AND  r.department_id = m.department_id
                AND  r.year = (SELECT year FROM dbo.convention_years WHERE status = 'active')
                AND  r.status LIKE N'denied[_]%'
                AND  NOT (r.status = N'denied_department' AND ISNULL(r.note, N'') = N'Said No'))
        ORDER BY v.lastName, v.firstName, v.suffix;
    `, (req) => {
        req.input("lastYear", sql.Int, Number.isInteger(lastYear) ? lastYear : null);
    });

    /**
     * Last year's reply as one of the filter values.
     *
     * @param {object} v Row.
     * @returns {'yes'|'no'|'maybe'|'other'|'none'|'new'|null}
     */
    const lastYearResponse = (v) => {
        if (!Number.isInteger(lastYear)) return null;
        if (v.ly_member == null) return 'new';
        const r = String(v.ly_response || '').trim().toLowerCase();
        if (!r) return 'none';
        return r === 'yes' || r === 'no' || r === 'maybe' ? r : 'other';
    };

    return (result.recordset || []).map((v) => ({
        id: v.id,
        firstName: v.firstName || '',
        lastName: v.lastName || '',
        suffix: v.suffix || null,
        email: v.email || null,
        phone: v.phone || null,
        smsCapable: !!v.smsCapable,
        smsOptedIn: !!v.sms_opted_in,
        sms_opted_out: !!v.sms_opted_out,
        active_current_year: !!v.active_current_year,
        registration_status: v.registration_status || '',
        gender: v.gender || null,
        ...positionSummaryFields(v),
        crews: parseIdList(v.crew_ids),
        last_year_response: lastYearResponse(v),
        last_year_response_text: Number.isInteger(lastYear) && v.ly_member != null
            ? ([v.ly_response, v.ly_response_other].filter(Boolean).join(': ') || null)
            : null,
    }));
}

// ============================================================
// MESSAGING CENTER — Invitations
// ============================================================


/**
 * Insert a single invitation record for one volunteer send.
 * Called once per volunteer per send operation.
 *
 * @param {{
 *   volunteerId:       number,
 *   token:             string,
 *   channel:           'email'|'sms'|'both',
 *   messageSubject:    string|null,
 *   messageBody:       string,
 *   sentBy:            string,
 *   conventionDayId?:  number|null,
 *   sessionId?:        number|null,
 *   shiftId?:          number|null,
 *   batchId?:          number|null
 * }} opts
 * @returns {Promise<number>} The new invitation id.
 */
export async function createInvitation({
    volunteerId,
    token,
    channel,
    messageSubject,
    messageBody,
    sentBy,
    conventionDayId = null,
    sessionId = null,
    shiftId = null,
    batchId = null,
}) {
    const result = await exec(`
        INSERT INTO dbo.invitations
            (volunteer_id, token, channel, message_subject, message_body,
             sent_by, convention_day_id, session_id, shift_id, batch_id)
        OUTPUT INSERTED.id
        VALUES
            (@volunteerId, @token, @channel, @messageSubject, @messageBody,
             @sentBy, @conventionDayId, @sessionId, @shiftId, @batchId);
    `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
        req.input('token', sql.NVarChar(100), token);
        req.input('channel', sql.NVarChar(10), channel);
        req.input('messageSubject', sql.NVarChar(255), messageSubject || null);
        req.input('messageBody', sql.NVarChar(sql.MAX), messageBody);
        req.input('sentBy', sql.NVarChar(100), sentBy || null);
        req.input('conventionDayId', sql.Int, conventionDayId || null);
        req.input('sessionId', sql.Int, sessionId || null);
        req.input('shiftId', sql.Int, shiftId || null);
        req.input('batchId', sql.Int, batchId || null);
    });

    return result.recordset?.[0]?.id;
}

/**
 * Update an existing invitation row to record a reminder send.
 * Increments reminder_count, stamps last_reminded_at, and records
 * the channel and sender. The original token is preserved so the
 * volunteer's existing RSVP link continues to work.
 *
 * @param {object} params
 * @param {number} params.id          - Invitation primary key.
 * @param {string} params.channel     - 'email', 'sms', or 'both'.
 * @param {string} [params.remindedBy] - Email/identifier of the sender.
 * @returns {Promise<void>}
 */
export async function remindInvitation({ id, channel, remindedBy }) {
    await exec(`
        UPDATE dbo.invitations
        SET last_reminded_at      = SYSUTCDATETIME(),
            reminder_count        = reminder_count + 1,
            last_reminded_channel = @channel,
            last_reminded_by      = @remindedBy
        WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, id);
        req.input('channel', sql.NVarChar(10), channel);
        req.input('remindedBy', sql.NVarChar(100), remindedBy || null);
    });
}

/**
 * Fetch the existing unrevoked, unanswered invitation row for a given
 * volunteer + batch combination. Used by the reminder send path to
 * retrieve the token to reuse.
 *
 * @param {number} volunteerId
 * @param {number} batchId
 * @returns {Promise<{ id: number, token: string }|null>}
 */
export async function getInvitationByVolunteerBatch(volunteerId, batchId) {
    const result = await exec(`
        SELECT id, token
        FROM dbo.invitations
        WHERE volunteer_id  = @volunteerId
          AND batch_id      = @batchId
          AND revoked       = 0
          AND responded_at  IS NULL;
    `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
        req.input('batchId', sql.Int, batchId);
    });
    return result.recordset?.[0] || null;
}

/**
 * Fetch a single invitation by its unique response token.
 * Used by the public RSVP route to validate and display the response page.
 *
 * @param {string} token
 * @returns {Promise<{
 *   id: number,
 *   volunteer_id: number,
 *   token: string,
 *   sent_at: Date,
 *   channel: string,
 *   message_subject: string|null,
 *   message_body: string|null,
 *   responded_at: Date|null,
 *   response: string|null,
 *   firstName: string,
 *   lastName: string
 * }|null>}
 */
/**
 * Fetch a single invitation by its unique response token.
 * Joins volunteer name, convention day, shift, event type, and
 * the first schedule assignment location for the RSVP page.
 *
 * @param {string} token
 * @returns {Promise<{
 *   id: number,
 *   volunteer_id: number,
 *   token: string,
 *   sent_at: Date,
 *   channel: string,
 *   message_subject: string|null,
 *   message_body: string|null,
 *   responded_at: Date|null,
 *   response: string|null,
 *   firstName: string,
 *   lastName: string,
 *   convention_day_id: number|null,
 *   day_label: string|null,
 *   convention_date: Date|null,
 *   program_start: string|null,
 *   program_end: string|null,
 *   shift_id: number|null,
 *   shift_label: string|null,
 *   shift_start: string|null,
 *   shift_end: string|null,
 *   event_type_name: string|null,
 *   event_type_color: string|null,
 *   location_name: string|null
 * }|null>}
 */
export async function getInvitationByToken(token) {
    const result = await exec(`
        SELECT
            i.id,
            i.volunteer_id,
            i.token,
            i.sent_at,
            i.channel,
            i.message_subject,
            i.message_body,
            i.responded_at,
            i.response,
            v.firstName,
            v.lastName,
            i.convention_day_id,
            i.session_id,
            cd.label           AS day_label,
            cd.convention_date,
            cd.program_start,
            cd.program_end,
            i.shift_id,
            i.session_id,
            sh.label           AS shift_label,
            sh.start_time      AS shift_start,
            sh.end_time        AS shift_end,
            sc.name            AS event_type_name,
            sc.color           AS event_type_color,
            i.response_other,
            i.revoked,
            i.response_source,
            i.previous_response,
            i.response_changed_at,
            i.last_reminded_channel,
            i.batch_id,
            b.response_config,
            b.name             AS batch_name,
            b.response_needed,
            b.is_recruitment,
            b.respond_by,
            b.message_type,
            b.department_id,
            d.name             AS department_name,
            v.registration_status,
            -- 3.14.0: a full account (password) or not, for the upgrade step.
            v.accountType      AS account_type,
            CAST(CASE WHEN v.passwordHash IS NULL THEN 0 ELSE 1 END AS BIT) AS has_password,
            v.email            AS volunteer_email,
            (
                SELECT TOP 1 lt.name
                FROM dbo.schedule_assignments sa
                JOIN dbo.locations_tasks lt ON lt.id = sa.location_task_id
                WHERE sa.shift_id = sh.id
                ORDER BY lt.name
            )                  AS location_name
        FROM dbo.invitations i
        INNER JOIN dbo.volunteer_in v
            ON v.id = i.volunteer_id
        LEFT JOIN dbo.invitation_batches b
            ON b.id = i.batch_id
        LEFT JOIN dbo.departments d
            ON d.id = b.department_id
        LEFT JOIN dbo.convention_days cd
            ON cd.id = i.convention_day_id
        LEFT JOIN dbo.shifts sh
            ON sh.id = i.shift_id
        LEFT JOIN dbo.scheduler_categories sc
            ON sc.id = sh.category_id
        WHERE i.token = @token;
    `, (req) => {
        req.input('token', sql.NVarChar(100), token);
    });

    return result.recordset?.[0] || null;
}

/**
 * The outcome of recording an answer.
 *
 * @typedef {Object} ResponseResult
 * @property {boolean} found - The invitation exists.
 * @property {number|null} invitationId
 * @property {boolean} changed - It already had a different answer.
 * @property {string|null} previousResponse - The answer before, when changed.
 * @property {string|null} previousOther
 */

/**
 * Record an answer to an invitation, keeping the earlier answer when it
 * changes (previous_response, response_changed_at, response_change_count)
 * and where the answer came from (response_source). A null response clears
 * it back to pending (oversight only).
 *
 * A Yes to a current-year recruitment campaign also activates a volunteer
 * Decently already approved (held as a Maybe at import). A later change away
 * from Yes does not undo that.
 *
 * Callers decide whether the answer is still allowed (lib/rsvp.js).
 *
 * @param {{
 *   token?:          string|null,
 *   invitationId?:   number|null,
 *   response:        string|null,
 *   responseOther?:  string|null,
 *   source:          'link'|'text'|'oversight',
 * }} opts - Give token or invitationId.
 * @returns {Promise<ResponseResult>}
 */
export async function recordInvitationResponse({ token = null, invitationId = null, response, responseOther = null, source }) {
    const result = await exec(`
        DECLARE @before TABLE (
            id             INT,
            old_response   NVARCHAR(50),
            old_other      NVARCHAR(500),
            old_responded  DATETIME2(3)
        );

        -- 1 when this replaces a different earlier answer
        UPDATE dbo.invitations
        SET
            previous_response       = CASE WHEN x.is_change = 1 THEN response       ELSE previous_response       END,
            previous_response_other = CASE WHEN x.is_change = 1 THEN response_other ELSE previous_response_other END,
            response_changed_at     = CASE WHEN x.is_change = 1 THEN SYSUTCDATETIME() ELSE response_changed_at END,
            response_change_count   = response_change_count + x.is_change,
            responded_at            = CASE WHEN @response IS NULL THEN NULL
                                           WHEN responded_at IS NULL OR x.is_change = 1 THEN SYSUTCDATETIME()
                                           ELSE responded_at END,
            response                = @response,
            response_other          = @responseOther,
            response_source         = CASE WHEN @response IS NULL THEN NULL ELSE @source END,
            last_updated            = SYSUTCDATETIME()
        OUTPUT INSERTED.id, DELETED.response, DELETED.response_other, DELETED.responded_at
        INTO @before
        FROM dbo.invitations
        CROSS APPLY (
            SELECT CASE WHEN responded_at IS NOT NULL
                         AND (ISNULL(response, N'') <> ISNULL(@response, N'')
                           OR ISNULL(response_other, N'') <> ISNULL(@responseOther, N''))
                        THEN 1 ELSE 0 END AS is_change
        ) x
        WHERE (@token IS NOT NULL AND token = @token)
           OR (@token IS NULL AND id = @invitationId);

        -- 3.15.0: from recruits.first_year a recruitment answer opens (or
        -- updates) the person's request for the campaign's department and
        -- year, and nothing is activated here (the department confirms).
        DECLARE @firstYear INT = TRY_CAST((SELECT setting_value FROM dbo.convention_settings
                                           WHERE setting_key = N'recruits.first_year') AS INT);
        DECLARE @ans NVARCHAR(10) = LOWER(LTRIM(RTRIM(ISNULL(@response, N''))));

        IF @firstYear IS NOT NULL AND @ans IN (N'yes', N'maybe')
        BEGIN
            MERGE dbo.volunteer_requests AS r
            USING (
                SELECT DISTINCT i.volunteer_id, b.department_id, b.year
                FROM   dbo.invitations i
                JOIN   dbo.invitation_batches b ON b.id = i.batch_id
                WHERE  i.id IN (SELECT id FROM @before)
                  AND  b.is_recruitment = 1
                  AND  b.year >= @firstYear
                  AND  ISNULL(i.revoked, 0) = 0
            ) AS s
            ON  r.volunteer_id = s.volunteer_id AND r.department_id = s.department_id AND r.year = s.year
            WHEN MATCHED THEN UPDATE SET
                answer    = @ans,
                -- Reopened only when they had said No. A department decline
                -- (at any step) stays until the department re-invites them
                -- (3.16.4: changing an answer no longer reopens a final
                -- decline; declined people are on no send list either).
                status    = CASE WHEN r.status = N'denied_department' AND r.note = N'Said No'
                                 THEN N'requested' ELSE r.status END,
                note      = CASE WHEN r.status = N'denied_department' AND r.note = N'Said No'
                                 THEN NULL ELSE r.note END,
                status_at = CASE WHEN r.status = N'denied_department' AND r.note = N'Said No'
                                 THEN SYSUTCDATETIME() ELSE r.status_at END
            WHEN NOT MATCHED THEN
                INSERT (volunteer_id, department_id, year, source, status, answer, status_by)
                VALUES (s.volunteer_id, s.department_id, s.year,
                        CASE WHEN @ans = N'yes' THEN N'invite_yes' ELSE N'invite_maybe' END,
                        N'requested', @ans, N'invitation answer');
        END
        ELSE IF @firstYear IS NOT NULL AND @ans = N'no'
        BEGIN
            UPDATE r
            SET    answer    = N'no',
                   status    = CASE WHEN r.status IN (N'requested', N'department_ok')
                                    THEN N'denied_department' ELSE r.status END,
                   note      = CASE WHEN r.status IN (N'requested', N'department_ok')
                                    THEN N'Said No' ELSE r.note END,
                   status_at = CASE WHEN r.status IN (N'requested', N'department_ok')
                                    THEN SYSUTCDATETIME() ELSE r.status_at END
            FROM   dbo.volunteer_requests r
            JOIN   dbo.invitations i        ON i.volunteer_id = r.volunteer_id
            JOIN   dbo.invitation_batches b ON b.id = i.batch_id
                                           AND b.department_id = r.department_id
                                           AND b.year = r.year
            WHERE  i.id IN (SELECT id FROM @before)
              AND  b.is_recruitment = 1
              AND  b.year >= @firstYear;
        END

        -- A volunteer Decently already approved (decently_import = 1) but who
        -- was held inactive as a Maybe becomes active on a Yes to one of the
        -- active year's recruitment campaigns — unless the department marked
        -- them not approved for this year. The campaign's department decides
        -- which membership is activated. Not in request years (3.15.0).
        IF @ans = N'yes'
        BEGIN
            UPDATE m
            SET    m.active_current_year = 1
            FROM   dbo.department_members m
            JOIN   dbo.volunteer_in v       ON v.id = m.volunteer_id
            JOIN   dbo.invitations i        ON i.volunteer_id = v.id
            JOIN   dbo.invitation_batches b ON b.id = i.batch_id
            WHERE  i.id IN (SELECT id FROM @before)
              AND  m.department_id = b.department_id
              AND  b.is_recruitment = 1
              AND  b.year = (SELECT year FROM dbo.convention_years WHERE status = 'active')
              AND  (@firstYear IS NULL OR b.year < @firstYear)
              AND  ISNULL(i.revoked, 0) = 0
              AND  m.decently_import = 1
              AND  m.active_current_year = 0
              AND  ISNULL(m.disapproved_year, 0)
                   <> (SELECT year FROM dbo.convention_years WHERE status = 'active')
              AND  v.registration_status <> 'archived';

            IF @@ROWCOUNT > 0
                UPDATE v
                SET    last_updated = SYSUTCDATETIME(),
                       edited_by    = 'recruitment reply: yes'
                FROM   dbo.volunteer_in v
                JOIN   dbo.invitations i ON i.volunteer_id = v.id
                WHERE  i.id IN (SELECT id FROM @before);
        END

        SELECT id, old_response, old_other, old_responded FROM @before;
    `, (req) => {
        req.input('token', sql.NVarChar(100), token || null);
        req.input('invitationId', sql.Int, invitationId || null);
        req.input('response', sql.NVarChar(50), response ?? null);
        req.input('responseOther', sql.NVarChar(500), responseOther || null);
        req.input('source', sql.VarChar(10), source);
    });

    const sets = result.recordsets || [];
    const row = sets[sets.length - 1]?.[0];
    if (!row) return { found: false, invitationId: null, changed: false, previousResponse: null, previousOther: null };
    const changed =
        !!row.old_responded &&
        ((row.old_response || '') !== (response || '') || (row.old_other || '') !== (responseOther || ''));
    return {
        found: true,
        invitationId: row.id,
        changed,
        previousResponse: changed ? row.old_response : null,
        previousOther: changed ? row.old_other : null,
    };
}

/**
 * A volunteer's invitations that a texted answer (reply 1, 2, 3 …) could
 * answer: not revoked, asking for a reply, in the active year's active
 * campaigns (a deactivated campaign never counts), and sent or last
 * reminded by text in the last 7 days, most recently texted first. Each
 * row carries what lib/rsvp.js needs to decide
 * whether the answer is still allowed. Run in the system scope (the SMS
 * webhook), so it searches every department.
 *
 * @param {number} volunteerId
 * @returns {Promise<Array<{
 *   id: number, token: string, batch_id: number, batch_name: string,
 *   family_id: number, last_texted_at: Date,
 *   department_id: number, department_name: string|null,
 *   response: string|null, response_other: string|null, responded_at: Date|null,
 *   firstName: string, lastName: string,
 *   response_config: string|null, respond_by: Date|null,
 *   convention_date: Date|null, revoked: boolean,
 *   message_body: string|null
 * }>>} message_body: the invitation as first sent (merge fields filled),
 *   used to send it again after a texted answer (routes/smsWebhookRoute.js).
 */
export async function getTextReplyInvitations(volunteerId) {
    const result = await exec(`
        SELECT *
        FROM (
            SELECT i.id, i.token, i.batch_id, b.name AS batch_name, b.department_id,
                   COALESCE(b.parent_batch_id, b.id) AS family_id,
                   d.name AS department_name, i.response, i.response_other,
                   i.responded_at, b.response_config, b.respond_by,
                   cd.convention_date, CAST(ISNULL(i.revoked, 0) AS BIT) AS revoked,
                   v.firstName, v.lastName, i.message_body,
                   -- When this invitation last reached them by text
                   CASE WHEN i.last_reminded_channel IN ('sms', 'both')
                             AND i.last_reminded_at > i.sent_at
                        THEN i.last_reminded_at
                        WHEN i.channel IN ('sms', 'both') THEN i.sent_at
                        ELSE i.last_reminded_at END AS last_texted_at
            FROM dbo.invitations i
            JOIN dbo.invitation_batches b ON b.id = i.batch_id
            JOIN dbo.volunteer_in v ON v.id = i.volunteer_id
            LEFT JOIN dbo.departments d ON d.id = b.department_id
            LEFT JOIN dbo.convention_days cd ON cd.id = i.convention_day_id
            WHERE i.volunteer_id = @volunteerId
              AND ISNULL(i.revoked, 0) = 0
              AND b.response_needed = 1
              AND b.active = 1
              AND b.year = (SELECT year FROM dbo.convention_years WHERE status = 'active')
              AND (i.channel IN ('sms', 'both') OR i.last_reminded_channel IN ('sms', 'both'))
        ) t
        -- Only invitations texted in the last 7 days: a reply answers a
        -- recent text, never a campaign from months ago.
        WHERE t.last_texted_at >= DATEADD(DAY, -7, SYSUTCDATETIME())
        ORDER BY t.last_texted_at DESC, t.id DESC;
    `, (req) => req.input('volunteerId', sql.Int, volunteerId));
    return result.recordset || [];
}

/**
 * Record a volunteer's answer from the RSVP page (by token).
 * Kept for older callers; see recordInvitationResponse.
 *
 * @param {string} token
 * @param {string} response
 * @param {string|null} [responseOther]
 * @returns {Promise<boolean>} True if the invitation was found.
 */
export async function markInvitationResponded(token, response, responseOther = null) {
    const r = await recordInvitationResponse({ token, response, responseOther, source: 'link' });
    return r.found;
}

// ============================================================
// MESSAGING CENTER — Message Templates
// ============================================================



/**
 * What lib/rsvp.js setAnswerForVolunteer needs to check an answer set by
 * oversight: the campaign's answers and whether the invitation is revoked.
 * Runs in the caller's department scope (RLS), so another department's
 * invitation returns null.
 *
 * @param {number} invitationId
 * @returns {Promise<{ id: number, revoked: boolean, response_needed: boolean,
 *   response_config: string|null }|null>}
 */
export async function getInvitationAnswerContext(invitationId) {
    const result = await exec(`
        SELECT i.id, CAST(ISNULL(i.revoked, 0) AS BIT) AS revoked,
               CAST(ISNULL(b.response_needed, 1) AS BIT) AS response_needed,
               b.response_config
        FROM dbo.invitations i
        LEFT JOIN dbo.invitation_batches b ON b.id = i.batch_id
        WHERE i.id = @id;
    `, (req) => req.input('id', sql.Int, invitationId));
    const row = result.recordset?.[0];
    return row
        ? { id: row.id, revoked: !!row.revoked, response_needed: !!row.response_needed, response_config: row.response_config ?? null }
        : null;
}

/**
 * Set an invitation's answer from the oversight Edit Volunteer tool (a
 * verbal RSVP). Pass null to clear it back to pending. The change is kept
 * like any other (recordInvitationResponse, source 'oversight').
 *
 * @param {number} invitationId
 * @param {'yes'|'no'|'maybe'|null} response
 * @returns {Promise<boolean>} True if a row was updated.
 */
export async function setInvitationResponseById(invitationId, response) {
    const r = await recordInvitationResponse({ invitationId, response: response ?? null, source: 'oversight' });
    return r.found;
}

/**
 * Fetch all active message templates, ordered by name.
 *
 * @returns {Promise<Array<{
 *   id: number,
 *   name: string,
 *   subject: string|null,
 *   body: string,
 *   created_by: string|null,
 *   created_at: Date,
 *   last_updated: Date|null
 * }>>}
 */
export async function getMessageTemplates() {
    const result = await exec(`
        SELECT id, name, subject, body, created_by, created_at, last_updated
        FROM dbo.message_templates
        WHERE active = 1
        ORDER BY name;
    `);

    return result.recordset || [];
}

/**
 * Fetch sessions for a convention day with their times formatted as strings.
 * Used by the scheduler to build time-period background bands.
 *
 * @param {number} dayId
 * @returns {Promise<Array<{id:number, label:string, start_time:string, end_time:string}>>}
 */
export async function getSessionsForDay(dayId) {
    const result = await exec(
        `SELECT id, label, start_time, end_time
         FROM dbo.sessions
         WHERE convention_day_id = @dayId
         ORDER BY start_time;`,
        (req) => req.input('dayId', sql.Int, dayId),
    );

    /**
     * Format a MSSQL TIME (epoch-anchored Date) as "h:mm AM/PM".
     * @param {Date|null} t
     * @returns {string|null}
     */
    function fmtTime(t) {
        if (!t) return null;
        const d = t instanceof Date ? t : new Date(t);
        const h = d.getUTCHours();
        const m = d.getUTCMinutes();
        const ap = h >= 12 ? 'PM' : 'AM';
        return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${ap}`;
    }

    return (result.recordset || []).map((r) => ({
        id: r.id,
        label: r.label || '',
        start_time: fmtTime(r.start_time),
        end_time: fmtTime(r.end_time),
    }));
}

/**
 * @typedef {object} ReportPerson
 * One seated person on the Schedule Report (3.4.0 adds the role fields).
 * @property {number} id
 * @property {string} firstName
 * @property {string} lastName
 * @property {string|null} phone
 * @property {string|null} note
 * @property {string} role_name
 * @property {string} role_short
 * @property {'lead'|'assistant'|'member'} role_tier
 * @property {string|null} role_color
 * @property {number} member_roles
 * @property {string|null} duty
 * @property {'double'|'conflict'} [overlap_kind]
 * @property {string} [overlap_note]
 */

/**
 * Build a structured report dataset for a convention day.
 * Returns departments → shifts → locations with every assigned volunteer.
 *
 * @param {number} dayId
 * @returns {Promise<{
 *   day:         { id:number, label:string, convention_date:string },
 *   departments: Array<{
 *     key:    string,
 *     name:   string,
 *     shifts: Array<{
 *       id:        number,
 *       label:     string,
 *       start_time:string,
 *       end_time:  string,
 *       locations: Array<{
 *         id:           number,
 *         name:         string,
 *         leaders:      Array<ReportPerson>,  lead- then assistant-tier seats (3.4.0)
 *         volunteers:   Array<ReportPerson>   member seats, by role then name
 *       }>
 *     }>
 *   }>
 * }>}
 */
export async function getSchedulerReportData(dayId) {
    const result = await exec(
        `SELECT
             cd.id                              AS day_id,
             cd.label                           AS day_label,
             CONVERT(VARCHAR(10), cd.convention_date, 120) AS convention_date,
             sh.id                              AS shift_id,
             sh.label                           AS shift_label,
             sc.dept_key,
             sc.name                            AS dept_name,
             sc.color                           AS dept_color,
             sc.icon                            AS dept_icon,
             sh.start_time                      AS shift_start,
             sh.end_time                        AS shift_end,
             sa.id                              AS assignment_id,
             lt.name                            AS location_name,
             (SELECT STRING_AGG(dsc.dept_key, ',')
              FROM dbo.shift_double_booking db
              JOIN dbo.scheduler_categories dsc ON dsc.id = db.category_id
              WHERE db.shift_id = sh.id)        AS double_booking_keys,
             ssa.slot_index,
             ssa.note                           AS vol_note,
             ${seatRoleSelectSql('ssa', 'sa', 'cr')},
             v.id                               AS vol_id,
             v.firstName                        AS vol_first,
             v.lastName                         AS vol_last,
             v.phone                            AS vol_phone
         FROM dbo.convention_days cd
         JOIN dbo.sessions sess   ON sess.convention_day_id = cd.id
         JOIN dbo.shifts   sh     ON sh.session_id = sess.id
                                 AND sh.category_id IS NOT NULL
         JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
         JOIN dbo.schedule_assignments sa ON sa.shift_id = sh.id
         JOIN dbo.locations_tasks      lt ON lt.id = sa.location_task_id
         LEFT JOIN dbo.shift_slot_assignments ssa
             ON  ssa.schedule_assignment_id = sa.id
             AND ssa.convention_day_id       = cd.id
         LEFT JOIN dbo.volunteer_in v
             ON  v.id = ssa.volunteer_id
             AND v.registration_status <> 'deleted'
         LEFT JOIN dbo.crew_roles cr ON cr.id = ssa.role_id
         WHERE cd.id = @dayId
         ORDER BY
             sc.name,
             sh.start_time,
             lt.name,
             ${roleTierRankSql('cr')},
             cr.sort_order,
             v.lastName,
             v.firstName;`,
        (req) => req.input('dayId', sql.Int, dayId),
    );

    const rows = result.recordset || [];
    if (rows.length === 0) return { day: null, departments: [] };

    /**
     * Format a MSSQL TIME (epoch-anchored Date) as "h:mm AM/PM".
     * @param {Date|null} t
     * @returns {string|null}
     */
    function fmtT(t) {
        if (!t) return null;
        const d = t instanceof Date ? t : new Date(t);
        const h = d.getUTCHours();
        const m = d.getUTCMinutes();
        const ap = h >= 12 ? 'PM' : 'AM';
        return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${ap}`;
    }

    /** @type {{id:number, label:string, convention_date:string}|null} */
    let day = null;
    /** @type {Map<string, {key:string, name:string, color:string|null, icon:string|null, shifts:Record<number,object>}>} */
    const depts = new Map();

    for (const r of rows) {
        if (!day) {
            day = { id: r.day_id, label: r.day_label, convention_date: r.convention_date };
        }

        if (!depts.has(r.dept_key)) {
            depts.set(r.dept_key, {
                key: r.dept_key,
                name: r.dept_name || r.dept_key,
                color: r.dept_color || null,
                icon: normalizeIconName(r.dept_icon),
                shifts: {},
            });
        }

        const deptShifts = depts.get(r.dept_key).shifts;
        if (!deptShifts[r.shift_id]) {
            const startD = r.shift_start ? new Date(r.shift_start) : null;
            const endD = r.shift_end ? new Date(r.shift_end) : null;
            deptShifts[r.shift_id] = {
                id: r.shift_id,
                label: r.shift_label,
                start_time: fmtT(r.shift_start),
                end_time: fmtT(r.shift_end),
                // For the overlap callouts below (3.1.0).
                start_mins: startD ? startD.getUTCHours() * 60 + startD.getUTCMinutes() : null,
                end_mins: endD ? endD.getUTCHours() * 60 + endD.getUTCMinutes() : null,
                double_booking: String(r.double_booking_keys || '')
                    .split(',').map((k) => k.trim()).filter(Boolean),
                locations: {},
            };
        }

        const locs = deptShifts[r.shift_id].locations;
        if (!locs[r.assignment_id]) {
            locs[r.assignment_id] = {
                id: r.assignment_id,
                name: r.location_name,
                leaders: [],
                volunteers: [],
            };
        }

        // Seats by role (3.4.0): lead and assistant seats are the location's
        // leaders; everyone else is listed under them, by role then name.
        // A person has one seat per location (uq_ssa_assignment_volunteer).
        if (r.vol_id) {
            const vol = {
                id: r.vol_id,
                firstName: r.vol_first,
                lastName: r.vol_last,
                phone: r.vol_phone || null,
                note: r.vol_note || null,
                ...seatRoleFields(r),
            };
            const loc = locs[r.assignment_id];
            if (vol.role_tier === 'lead' || vol.role_tier === 'assistant') loc.leaders.push(vol);
            else loc.volunteers.push(vol);
        }
    }

    // Overlap callouts (3.1.0). A person on two overlapping shifts is split
    // between them, which affects manpower on both, so the printed and
    // published schedule says so: overlap_kind 'double' when the shifts allow
    // it (shift_double_booking — either shift lists the other's crew),
    // 'conflict' otherwise; overlap_note names the other shift(s). Each
    // shift also counts how many of its people are double booked.
    /** @type {Map<number, Array<{ vol: any, shift: any, dept: any, loc: any }>>} */
    const placements = new Map();
    for (const dept of depts.values()) {
        for (const shift of Object.values(dept.shifts)) {
            for (const loc of Object.values(shift.locations)) {
                for (const vol of [...loc.leaders, ...loc.volunteers]) {
                    if (!vol) continue;
                    if (!placements.has(vol.id)) placements.set(vol.id, []);
                    placements.get(vol.id).push({ vol, shift, dept, loc });
                }
            }
        }
    }
    /** @type {Map<number, Set<number>>} shift id → people on it with an overlap */
    const overlapPeople = new Map();
    for (const list of placements.values()) {
        if (list.length < 2) continue;
        for (const a of list) {
            if (a.shift.start_mins == null || a.shift.end_mins == null) continue;
            const others = list.filter((b) =>
                b !== a &&
                b.shift.start_mins != null && b.shift.end_mins != null &&
                b.shift.start_mins < a.shift.end_mins &&
                a.shift.start_mins < b.shift.end_mins);
            if (others.length === 0) continue;
            const allowed = others.every((b) => overlapAllowedByCrews(
                { dept_key: a.dept.key, double_booking: a.shift.double_booking },
                { dept_key: b.dept.key, double_booking: b.shift.double_booking }));
            a.vol.overlap_kind = allowed ? 'double' : 'conflict';
            a.vol.overlap_note = (allowed ? 'Double booked — also ' : 'Conflict — also ') +
                others.map((b) =>
                    `${b.dept.name} · ${b.shift.label}` +
                    (b.loc.name ? ` at ${b.loc.name}` : '') +
                    (b.shift.start_time ? ` (${b.shift.start_time} – ${b.shift.end_time})` : '')).join('; ');
            if (!overlapPeople.has(a.shift.id)) overlapPeople.set(a.shift.id, new Set());
            overlapPeople.get(a.shift.id).add(a.vol.id);
        }
    }

    return {
        day,
        departments: Array.from(depts.values()).map((dept) => ({
            ...dept,
            shifts: Object.values(dept.shifts).map((s) => ({
                ...s,
                double_booked_count: overlapPeople.get(s.id)?.size || 0,
                locations: Object.values(s.locations),
            })),
        })),
    };
}

/**
 * Get a volunteer's full schedule across all convention days for a year.
 *
 * Returns assignments organized by day, each containing shift info,
 * location, the seat's role and duty, and the location's leaders (3.4.0:
 * everyone in a lead or assistant seat but the volunteer themself).
 *
 * @param {number} volunteerId
 * @param {number} year
 * @returns {Promise<{days: Array<{
 *   id: number,
 *   label: string,
 *   convention_date: string|null,
 *   assignments: Array<{
 *     shift_id: number,
 *     shift_label: string,
 *     dept_key: string,
 *     dept_name: string,
 *     dept_color: string|null,
 *     dept_icon: string|null,
 *     start_time: string|null,
 *     end_time: string|null,
 *     location_name: string,
 *     role_name: string, role_short: string, role_tier: string,
 *     role_color: string|null, member_roles: number, duty: string|null,
 *     note: string|null,
 *     display_note: string|null,
 *     overlap_kind?: 'double'|'conflict',
 *     double_with?: string,
 *     conflict_with?: string,
 *     leaders: LocationLeader[],
 *     neighbours: import('./scheduleNeighbours.js').NeighbourGroup[],
 *   }>
 * }>}>}  neighbours (3.11.0): with / before / after you, for crews with
 *        neighbouring contacts on schedules; else [].
 */
export async function getVolunteerScheduleReport(volunteerId, year) {
    /** @param {string|null} s Comma list of crew keys. @returns {string[]} */
    const splitKeys = (s) => String(s || '').split(',').map((k) => k.trim()).filter(Boolean);
    /** @param {Date|string|null} t @returns {string|null} */
    function fmtT(t) {
        if (!t) return null;
        const d = t instanceof Date ? t : new Date(t);
        const h = d.getUTCHours(), m = d.getUTCMinutes(), ap = h >= 12 ? 'PM' : 'AM';
        return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${ap}`;
    }

    // 1) All assignments for this volunteer in the given year
    const assignRes = await exec(
        `SELECT
             cd.id                              AS day_id,
             cd.label                           AS day_label,
             CONVERT(VARCHAR(10), cd.convention_date, 120) AS convention_date,
             sh.id                              AS shift_id,
             sh.label                           AS shift_label,
             sc.dept_key,
             sc.name                            AS dept_name,
             sc.color                           AS dept_color,
             sc.icon                            AS dept_icon,
             (SELECT STRING_AGG(dsc.dept_key, ',')
              FROM dbo.shift_double_booking db
              JOIN dbo.scheduler_categories dsc ON dsc.id = db.category_id
              WHERE db.shift_id = sh.id)        AS double_booking_keys,
             sh.start_time                      AS shift_start,
             sh.end_time                        AS shift_end,
             sh.category_id,
             lt.name                            AS location_name,
             sa.id                              AS assignment_id,
             ssa.note                           AS vol_note,
             ${seatRoleSelectSql('ssa', 'sa', 'cr')}
         FROM dbo.shift_slot_assignments ssa
         JOIN dbo.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
         JOIN dbo.shifts sh               ON sh.id = sa.shift_id
         LEFT JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
         JOIN dbo.sessions sess           ON sess.id = sh.session_id
         JOIN dbo.convention_days cd      ON cd.id = ssa.convention_day_id
         JOIN dbo.locations_tasks lt      ON lt.id = sa.location_task_id
         LEFT JOIN dbo.crew_roles cr      ON cr.id = ssa.role_id
         WHERE ssa.volunteer_id = @volunteerId
           AND cd.year = @year
         ORDER BY cd.convention_date, sh.start_time, lt.name;`,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
            req.input('year', sql.Int, year);
        },
    );

    const rows = assignRes.recordset || [];
    if (rows.length === 0) return { days: [] };

    // 2) The leaders of every location the volunteer is on (3.4.0: lead and
    //    assistant seats, by role)
    const leaderMap = await getLocationLeaders(rows.map((r) => r.assignment_id));

    // 2b) With / before / after you, for crews that list them (3.11.0)
    const neighbourMap = await neighbourGroupsForSeats(
        rows.map((r) => ({
            assignment_id: r.assignment_id,
            category_id: r.category_id ?? null,
            location_name: r.location_name,
            dept_name: r.dept_name || r.dept_key,
            start_time: fmtT(r.shift_start),
            end_time: fmtT(r.shift_end),
        })),
        volunteerId,
    );

    // 3) Group by day
    /** @type {Record<number, {id:number, label:string, convention_date:string|null, assignments:Array}>} */
    const dayMap = {};
    for (const r of rows) {
        if (!dayMap[r.day_id]) {
            dayMap[r.day_id] = {
                id: r.day_id,
                label: r.day_label,
                convention_date: r.convention_date || null,
                assignments: [],
            };
        }
        dayMap[r.day_id].assignments.push({
            shift_id: r.shift_id,
            shift_label: r.shift_label,
            dept_key: r.dept_key,
            dept_name: r.dept_name || r.dept_key || '',
            dept_color: r.dept_color || null,
            dept_icon: normalizeIconName(r.dept_icon),
            double_booking: splitKeys(r.double_booking_keys),
            start_time: fmtT(r.shift_start),
            end_time: fmtT(r.shift_end),
            start_mins: timeToMins(r.shift_start),
            end_mins: timeToMins(r.shift_end),
            location_name: r.location_name,
            ...seatRoleFields(r),
            note: r.vol_note || null,
            leaders: (leaderMap.get(r.assignment_id) || [])
                .filter((l) => l.volunteer_id !== volunteerId),
            neighbours: neighbourMap.get(r.assignment_id) || [],
        });
    }

    // Overlapping shifts on a day are called out to the volunteer (3.1.0).
    const days = Object.values(dayMap);
    for (const day of days) {
        day.has_overlap = markOverlappingAssignments(day.assignments);
        for (const a of day.assignments) a.display_note = scheduleDisplayNote(a.note, !!a.overlap_with);
    }

    return { days };
}

/**
 * Note text to show on a volunteer's schedule card.
 *
 * The scheduler saves conflict notes such as
 * "Overlap: Signs · Morning (8:00 AM–12:00 PM); Unavailable from 9:00 AM".
 * When the card already carries the overlap callout, the "Overlap:" /
 * "Conflict" parts repeat it, so they are dropped and anything else
 * (blackout notes, free text) is kept.
 *
 * @param {string|null} note          Saved slot note.
 * @param {boolean}     hasCallout    True when the card shows the overlap callout.
 * @returns {string|null} Note to display, or null when nothing is left.
 */
export function scheduleDisplayNote(note, hasCallout) {
    if (!note) return null;
    if (!hasCallout) return note;
    const kept = String(note)
        .split(/;\s*/)
        .map((part) => part.trim())
        .filter((part) => part && !/^(overlap|conflict)\b/i.test(part));
    return kept.length ? kept.join('; ') : null;
}

/**
 * Insert a new message template.
 *
 * @param {{
 *   name: string,
 *   subject: string|null,
 *   body: string,
 *   createdBy: string
 * }} opts
 * @returns {Promise<number>} The new template id.
 */
export async function createMessageTemplate({ name, subject, body, createdBy }) {
    const result = await exec(`
        INSERT INTO dbo.message_templates (name, subject, body, created_by)
        OUTPUT INSERTED.id
        VALUES (@name, @subject, @body, @createdBy);
    `, (req) => {
        req.input('name', sql.NVarChar(100), name);
        req.input('subject', sql.NVarChar(255), subject || null);
        req.input('body', sql.NVarChar(sql.MAX), body);
        req.input('createdBy', sql.NVarChar(100), createdBy || null);
    });

    return result.recordset?.[0]?.id;
}

/**
 * Update an existing message template by id.
 * Stamps last_updated to current UTC time.
 *
 * @param {number} id
 * @param {{
 *   name: string,
 *   subject: string|null,
 *   body: string
 * }} fields
 * @returns {Promise<boolean>} True if a row was updated.
 */
export async function updateMessageTemplate(id, { name, subject, body }) {
    const result = await exec(`
        UPDATE dbo.message_templates
        SET
            name         = @name,
            subject      = @subject,
            body         = @body,
            last_updated = SYSUTCDATETIME()
        WHERE id = @id AND active = 1;
    `, (req) => {
        req.input('id', sql.Int, id);
        req.input('name', sql.NVarChar(100), name);
        req.input('subject', sql.NVarChar(255), subject || null);
        req.input('body', sql.NVarChar(sql.MAX), body);
    });

    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Soft-delete a message template by setting active = 0.
 * Hard deletes are avoided so sent invitation records retain their context.
 *
 * @param {number} id
 * @returns {Promise<boolean>} True if a row was updated.
 */
export async function deleteMessageTemplate(id) {
    const result = await exec(`
        UPDATE dbo.message_templates
        SET active = 0, last_updated = SYSUTCDATETIME()
        WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, id);
    });

    return (result.rowsAffected?.[0] ?? 0) > 0;
}
// ============================================================
// MESSAGING CENTER — Event picker (for invite linking)
// ============================================================

/**
 * Fetch all convention days for the current year, each with their
 * sessions and shifts nested in. Used to build the cascading event
 * picker in the Messaging Center compose area.
 *
 * Returns days ordered by date. Within each day, sessions are ordered
 * by start_time. Within each session, shifts are ordered by start_time.
 * Event type name and color are joined onto each shift.
 *
 * @param {number} year
 * @returns {Promise<Array<{
 *   id: number,
 *   label: string,
 *   convention_date: Date,
 *   program_start: string,
 *   program_end: string,
 *   sessions: Array<{
 *     id: number,
 *     label: string,
 *     start_time: string,
 *     end_time: string,
 *     shifts: Array<{
 *       id: number,
 *       label: string,
 *       start_time: string,
 *       end_time: string,
 *       event_type_name: string,
 *       event_type_color: string|null
 *     }>
 *   }>
 * }>>}
 */
export async function getConventionDaysWithShifts(year) {
    const result = await exec(`
        SELECT
            cd.id          AS day_id,
            cd.label       AS day_label,
            cd.convention_date,
            cd.program_start,
            cd.program_end,
            se.id          AS session_id,
            se.label       AS session_label,
            se.start_time  AS session_start,
            se.end_time    AS session_end,
            sh.id          AS shift_id,
            sh.label       AS shift_label,
            sh.start_time  AS shift_start,
            sh.end_time    AS shift_end,
            sc.name        AS event_type_name,
            sc.color       AS event_type_color
        FROM dbo.convention_days cd
        LEFT JOIN dbo.sessions se
            ON se.convention_day_id = cd.id
        LEFT JOIN dbo.shifts sh
            ON sh.session_id = se.id
        LEFT JOIN dbo.scheduler_categories sc
            ON sc.id = sh.category_id
        WHERE cd.year = @year
        ORDER BY
            cd.convention_date,
            se.start_time,
            sh.start_time;
    `, (req) => {
        req.input('year', sql.Int, year);
    });

    // ── Nest into day → session → shift oversight structure──────────────────────
    /** @type {Map<number, object>} */
    const dayMap = new Map();

    for (const row of (result.recordset || [])) {
        // Day
        if (!dayMap.has(row.day_id)) {
            dayMap.set(row.day_id, {
                id: row.day_id,
                label: row.day_label,
                convention_date: row.convention_date,
                program_start: row.program_start,
                program_end: row.program_end,
                sessions: new Map(),
            });
        }
        const day = dayMap.get(row.day_id);

        if (!row.session_id) continue; // day has no sessions yet

        // Session
        if (!day.sessions.has(row.session_id)) {
            day.sessions.set(row.session_id, {
                id: row.session_id,
                label: row.session_label,
                start_time: row.session_start,
                end_time: row.session_end,
                shifts: [],
            });
        }
        const session = day.sessions.get(row.session_id);

        if (!row.shift_id) continue; // session has no shifts yet

        // Shift (avoid dupes from the LEFT JOIN)
        if (!session.shifts.some((s) => s.id === row.shift_id)) {
            session.shifts.push({
                id: row.shift_id,
                label: row.shift_label,
                start_time: row.shift_start,
                end_time: row.shift_end,
                event_type_name: row.event_type_name || '',
                event_type_color: row.event_type_color || null,
            });
        }
    }

    // Convert nested Maps to arrays for JSON serialisation
    return Array.from(dayMap.values()).map((day) => ({
        ...day,
        sessions: Array.from(day.sessions.values()),
    }));
}

// ============================================================
// MESSAGING CENTER — Invitation Tracker queries
// ============================================================

/**
 * Fetch all invitations with volunteer name, event context, and response
 * status for the Invitation Tracker page.
 *
 * Optionally filter by:
 *  - conventionDayId  — only invitations linked to a specific day
 *  - response         — 'yes' | 'no' | 'maybe' | 'pending' (null responded_at)
 *
 * Returns rows ordered by sent_at DESC so newest sends appear first.
 *
 * @param {{
 *   conventionDayId?: number|null,
 *   response?: 'yes'|'no'|'maybe'|'pending'|'all'
 * }} [filters={}]
 * @returns {Promise<Array<{
 *   id: number,
 *   volunteer_id: number,
 *   firstName: string,
 *   lastName: string,
 *   token: string,
 *   sent_at: Date,
 *   channel: string,
 *   message_subject: string|null,
 *   responded_at: Date|null,
 *   response: string|null,
 *   sent_by: string|null,
 *   convention_day_id: number|null,
 *   day_label: string|null,
 *   convention_date: Date|null,
 *   shift_id: number|null,
 *   shift_label: string|null,
 *   shift_start: string|null,
 *   shift_end: string|null,
 *   event_type_name: string|null,
 *   event_type_color: string|null
 * }>>}
 */
// export async function getInvitationsForTracker({ conventionDayId = null, response = 'all' } = {}) {
//     const filters = [];
//     if (conventionDayId) filters.push('i.convention_day_id = @dayId');
//     if (response === 'pending') filters.push('i.responded_at IS NULL');
//     else if (response === 'yes')   filters.push("i.response = 'yes'");
//     else if (response === 'no')    filters.push("i.response = 'no'");
//     else if (response === 'maybe') filters.push("i.response = 'maybe'");

//     const whereClause = filters.length > 0
//         ? 'WHERE ' + filters.join(' AND ')
//         : '';

//     const tsql = `
//         SELECT
//             i.id,
//             i.volunteer_id,
//             v.firstName,
//             v.lastName,
//             i.token,
//             i.sent_at,
//             i.channel,
//             i.message_subject,
//             i.responded_at,
//             i.response,
//             i.sent_by,
//             i.convention_day_id,
//             cd.label           AS day_label,
//             cd.convention_date,
//             i.shift_id,
//             i.session_id,
//             sh.label           AS shift_label,
//             sh.start_time      AS shift_start,
//             sh.end_time        AS shift_end,
//             et.name            AS event_type_name,
//             et.color           AS event_type_color
//         FROM dbo.invitations i
//         INNER JOIN dbo.volunteer_in v
//             ON v.id = i.volunteer_id
//         LEFT JOIN dbo.convention_days cd
//             ON cd.id = i.convention_day_id
//         LEFT JOIN dbo.shifts sh
//             ON sh.id = i.shift_id
//         LEFT JOIN dbo.event_types et
//             ON et.id = sh.event_type_id
//         ${whereClause}
//         ORDER BY i.sent_at DESC;
//     `;

//     const result = await exec(tsql, (req) => {
//         if (conventionDayId) req.input('dayId', sql.Int, conventionDayId);
//     });

//     return result.recordset || [];
// }

/**
 * For a given list of volunteer IDs and a convention day, return the IDs
 * of volunteers who already have an open (unanswered) invitation for that day.
 * Used by the send route to warn before double-sending.
 *
 * @param {number[]} volunteerIds
 * @param {number} conventionDayId
 * @returns {Promise<number[]>} Subset of volunteerIds that have pending invites.
 */
export async function getVolunteersWithPendingInvites(volunteerIds, conventionDayId) {
    if (!volunteerIds.length) return [];

    const params = volunteerIds.map((_, i) => `@v${i}`).join(', ');
    const result = await exec(`
        SELECT DISTINCT volunteer_id
        FROM dbo.invitations
        WHERE convention_day_id = @dayId
          AND responded_at IS NULL
          AND volunteer_id IN (${params});
    `, (req) => {
        req.input('dayId', sql.Int, conventionDayId);
        volunteerIds.forEach((id, i) => req.input(`v${i}`, sql.Int, id));
    });

    return (result.recordset || []).map((r) => r.volunteer_id);
}

/**
 * Pending invite check at deepest context level:
 * shift > session > day.
 */
export async function getVolunteersWithPendingInvitesDeep(
    volunteerIds,
    { conventionDayId = null, sessionId = null, shiftId = null } = {}
) {
    if (!volunteerIds.length || !conventionDayId) return [];

    const params = volunteerIds.map((_, i) => `@v${i}`).join(", ");

    // Determine “key” by choosing the deepest provided context
    const useShift = !!shiftId;
    const useSession = !useShift && !!sessionId;
    const useDay = !useShift && !useSession && !!conventionDayId;

    const result = await exec(`
    SELECT DISTINCT volunteer_id
    FROM dbo.invitations
    WHERE responded_at IS NULL
      AND volunteer_id IN (${params})
      AND (
        (${useShift ? 1 : 0} = 1 AND shift_id = @shiftId)
        OR
        (${useSession ? 1 : 0} = 1 AND shift_id IS NULL AND session_id = @sessionId)
        OR
        (${useDay ? 1 : 0} = 1 AND shift_id IS NULL AND session_id IS NULL AND convention_day_id = @dayId)
      );
  `, (req) => {
        req.input("dayId", sql.Int, conventionDayId);
        req.input("sessionId", sql.Int, sessionId);
        req.input("shiftId", sql.Int, shiftId);
        volunteerIds.forEach((id, i) => req.input(`v${i}`, sql.Int, id));
    });

    return (result.recordset || []).map(r => r.volunteer_id);
}

/**
 * Check whether a volunteer has already acknowledged ("yes")
 * a meeting (convention day).
 */
export async function hasAcceptedMeeting(volunteerId, conventionDayId) {
    const result = await exec(`
    SELECT TOP 1 1
    FROM dbo.invitations
    WHERE volunteer_id = @volunteerId
      AND convention_day_id = @dayId
      AND responded_at IS NOT NULL
      AND response = 'yes'
  `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
        req.input('dayId', sql.Int, conventionDayId);
    });

    return result.recordset.length > 0;
}
/**
 * True if volunteer already responded "yes" for the same context key:
 * shift > session > day.
 */
export async function hasAcceptedInviteContext(
    volunteerId,
    { conventionDayId = null, sessionId = null, shiftId = null } = {}
) {
    const useShift = !!shiftId;
    const useSession = !useShift && !!sessionId;
    const useDay = !useShift && !useSession && !!conventionDayId;

    if (!useShift && !useSession && !useDay) return false;

    const result = await exec(`
    SELECT TOP 1 1
    FROM dbo.invitations
    WHERE volunteer_id = @volunteerId
      AND responded_at IS NOT NULL
      AND response = 'yes'
      AND (
        (${useShift ? 1 : 0} = 1 AND shift_id = @shiftId)
        OR
        (${useSession ? 1 : 0} = 1 AND shift_id IS NULL AND session_id = @sessionId)
        OR
        (${useDay ? 1 : 0} = 1 AND shift_id IS NULL AND session_id IS NULL AND convention_day_id = @dayId)
      );
  `, (req) => {
        req.input("volunteerId", sql.Int, volunteerId);
        req.input("dayId", sql.Int, conventionDayId);
        req.input("sessionId", sql.Int, sessionId);
        req.input("shiftId", sql.Int, shiftId);
    });

    return result.recordset.length > 0;
}

// ============================================================
// CAMPAIGN SENDS — one row per Campaign Center send
// ============================================================

/**
 * Start the record of one Campaign Center send (dbo.campaign_sends). The
 * counts are filled in by finishCampaignSend once every recipient is done.
 *
 * @param {{
 *   batchId:         number,
 *   kind:            'original'|'added'|'reminder',
 *   messageSubject:  string|null,
 *   messageBody:     string,
 *   channels:        'email'|'sms'|'both',
 *   sentBy:          string|null,
 *   runId:           string,
 * }} d
 * @returns {Promise<number>} The new send id.
 */
export async function createCampaignSend(d) {
    const result = await exec(`
        INSERT INTO dbo.campaign_sends
            (department_id, batch_id, kind, message_subject, message_body,
             channels, sent_by, run_id)
        OUTPUT INSERTED.id
        VALUES
            (CAST(SESSION_CONTEXT(N'department_id') AS INT), @batchId, @kind,
             @subject, @body, @channels, @sentBy, @runId);
    `, (req) => {
        req.input('batchId', sql.Int, d.batchId);
        req.input('kind', sql.VarChar(12), d.kind);
        req.input('subject', sql.NVarChar(255), d.messageSubject || null);
        req.input('body', sql.NVarChar(sql.MAX), d.messageBody);
        req.input('channels', sql.VarChar(10), d.channels);
        req.input('sentBy', sql.NVarChar(100), d.sentBy || null);
        req.input('runId', sql.NVarChar(64), d.runId);
    });
    return result.recordset?.[0]?.id;
}

/**
 * One person's line in a send's record.
 *
 * @typedef {Object} CampaignSendRecipient
 * @property {number|null} volunteerId
 * @property {number|null} invitationId
 * @property {string} name - "Last, First" at send time.
 * @property {'email'|'sms'|'both'|null} channel - What actually went out.
 * @property {'sent'|'email_only'|'skipped'|'error'} outcome
 * @property {string|null} reason - Why skipped, failed or email only.
 */

/**
 * Save who a send went to, and its counts (dbo.campaign_send_recipients,
 * dbo.campaign_sends). Rows are inserted in chunks to stay under SQL
 * Server's 2,100-parameter limit.
 *
 * @param {number} sendId
 * @param {CampaignSendRecipient[]} recipients
 * @returns {Promise<void>}
 */
export async function finishCampaignSend(sendId, recipients) {
    const CHUNK = 250; // 7 parameters per row
    for (let start = 0; start < recipients.length; start += CHUNK) {
        const chunk = recipients.slice(start, start + CHUNK);
        const values = chunk
            .map((_, i) => `(CAST(SESSION_CONTEXT(N'department_id') AS INT), @send, @v${i}, @i${i}, @n${i}, @c${i}, @o${i}, @r${i})`)
            .join(',\n            ');
        await exec(`
        INSERT INTO dbo.campaign_send_recipients
            (department_id, send_id, volunteer_id, invitation_id, recipient_name,
             channel, outcome, reason)
        VALUES
            ${values};
        `, (req) => {
            req.input('send', sql.Int, sendId);
            chunk.forEach((r, i) => {
                req.input(`v${i}`, sql.Int, r.volunteerId ?? null);
                req.input(`i${i}`, sql.Int, r.invitationId ?? null);
                req.input(`n${i}`, sql.NVarChar(200), r.name ? String(r.name).slice(0, 200) : null);
                req.input(`c${i}`, sql.VarChar(10), r.channel || null);
                req.input(`o${i}`, sql.VarChar(12), r.outcome);
                req.input(`r${i}`, sql.NVarChar(200), r.reason ? String(r.reason).slice(0, 200) : null);
            });
        });
    }

    const count = (outcome) => recipients.filter((r) => r.outcome === outcome).length;
    await exec(`
        UPDATE dbo.campaign_sends
        SET recipient_count = @total,
            sent_count      = @sent,
            skipped_count   = @skipped,
            error_count     = @errors
        WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, sendId);
        req.input('total', sql.Int, recipients.length);
        req.input('sent', sql.Int, count('sent') + count('email_only'));
        req.input('skipped', sql.Int, count('skipped'));
        req.input('errors', sql.Int, count('error'));
    });
}

/**
 * Number of sends and the latest send time for every campaign family (a
 * top-level campaign plus its follow-ups), keyed by the top-level id.
 * Used by the Invitation Tracker's campaign cards.
 *
 * @returns {Promise<Map<number, { sendCount: number, lastSentAt: Date|null }>>}
 */
export async function getCampaignSendSummaries() {
    const result = await exec(`
        SELECT COALESCE(b.parent_batch_id, b.id) AS root_id,
               COUNT(*)                          AS send_count,
               MAX(cs.sent_at)                   AS last_sent_at
        FROM dbo.campaign_sends cs
        JOIN dbo.invitation_batches b ON b.id = cs.batch_id
        GROUP BY COALESCE(b.parent_batch_id, b.id);
    `);
    return new Map((result.recordset || []).map((r) => [
        r.root_id,
        { sendCount: r.send_count, lastSentAt: r.last_sent_at || null },
    ]));
}

/**
 * Every send of a campaign family (the campaign and its follow-ups), oldest
 * first, each with its recipients and what happened to their texts and
 * emails (dbo.message_deliveries, source 'campaign', linked by run_id).
 *
 * @param {number} rootBatchId - The top-level campaign's id.
 * @returns {Promise<Array<{
 *   id: number, batch_id: number, batch_name: string, is_follow_up: boolean,
 *   kind: string, message_subject: string|null, message_body: string|null,
 *   channels: string|null, sent_by: string|null, sent_at: Date,
 *   recipient_count: number, sent_count: number, skipped_count: number,
 *   error_count: number, is_backfill: boolean,
 *   recipients: Array<{
 *     volunteer_id: number|null, invitation_id: number|null,
 *     recipient_name: string|null, channel: string|null, outcome: string,
 *     reason: string|null,
 *     deliveries: Array<{ channel: string, status: string, error_code: number|null }>
 *   }>
 * }>>}
 */
export async function getCampaignFamilySends(rootBatchId) {
    const family = `
        SELECT id FROM dbo.invitation_batches
        WHERE id = @root OR parent_batch_id = @root`;
    const bind = (req) => req.input('root', sql.Int, rootBatchId);

    const [sendsRes, peopleRes, deliveriesRes] = await Promise.all([
        exec(`
        SELECT cs.id, cs.batch_id, b.name AS batch_name,
               CAST(CASE WHEN b.parent_batch_id IS NULL THEN 0 ELSE 1 END AS BIT) AS is_follow_up,
               cs.kind, cs.message_subject, cs.message_body, cs.channels,
               cs.sent_by, cs.sent_at, cs.recipient_count, cs.sent_count,
               cs.skipped_count, cs.error_count, cs.is_backfill
        FROM dbo.campaign_sends cs
        JOIN dbo.invitation_batches b ON b.id = cs.batch_id
        WHERE cs.batch_id IN (${family})
        ORDER BY cs.sent_at, cs.id;`, bind),
        exec(`
        SELECT r.send_id, r.volunteer_id, r.invitation_id, r.recipient_name,
               r.channel, r.outcome, r.reason
        FROM dbo.campaign_send_recipients r
        JOIN dbo.campaign_sends cs ON cs.id = r.send_id
        WHERE cs.batch_id IN (${family})
        ORDER BY r.recipient_name, r.id;`, bind),
        exec(`
        SELECT cs.id AS send_id, d.volunteer_id, d.channel, d.status, d.error_code
        FROM dbo.campaign_sends cs
        JOIN dbo.message_deliveries d
          ON d.run_id = cs.run_id AND d.source = 'campaign'
        WHERE cs.batch_id IN (${family})
          AND cs.run_id IS NOT NULL;`, bind),
    ]);

    /** @type {Map<string, Array<{ channel: string, status: string, error_code: number|null }>>} */
    const deliveries = new Map();
    for (const d of deliveriesRes.recordset || []) {
        const key = `${d.send_id}:${d.volunteer_id}`;
        if (!deliveries.has(key)) deliveries.set(key, []);
        deliveries.get(key).push({ channel: d.channel, status: d.status, error_code: d.error_code ?? null });
    }

    /** @type {Map<number, Array<object>>} */
    const people = new Map();
    for (const r of peopleRes.recordset || []) {
        if (!people.has(r.send_id)) people.set(r.send_id, []);
        people.get(r.send_id).push({
            volunteer_id: r.volunteer_id,
            invitation_id: r.invitation_id,
            recipient_name: r.recipient_name,
            channel: r.channel,
            outcome: r.outcome,
            reason: r.reason,
            deliveries: deliveries.get(`${r.send_id}:${r.volunteer_id}`) || [],
        });
    }

    return (sendsRes.recordset || []).map((s) => ({
        ...s,
        is_follow_up: !!s.is_follow_up,
        is_backfill: !!s.is_backfill,
        recipients: people.get(s.id) || [],
    }));
}

// ============================================================
// INVITATION BATCHES
// ============================================================

/**
 * Fetch all active invitation batches for a given year, with
 * convention day and shift context joined in. Ordered by created_at DESC.
 *
 * @param {number} year
 * @returns {Promise<Array<{
 *   id: number,
 *   name: string,
 *   convention_day_id: number|null,
 *   shift_id: number|null,
 *   day_label: string|null,
 *   convention_date: Date|null,
 *   shift_label: string|null,
 *   event_type_name: string|null,
 *   message_subject: string|null,
 *   message_body: string|null,
 *   year: number,
 *   created_by: string|null,
 *   created_at: Date,
 *   response_config: string|null,
 *   volunteer_count: number
 * }>>}
 */
export async function getInvitationBatches(year) {
    const result = await exec(
        `
SELECT
            b.id,
            b.name,
            b.convention_day_id,
            b.shift_id,
            b.parent_batch_id,
            pb.name            AS parent_name,
            b.response_needed,
            b.is_recruitment,
            b.message_type,
            b.respond_by,
            -- NVARCHAR(MAX) can't be grouped, so it's read per campaign
            (SELECT rc.response_config FROM dbo.invitation_batches rc
             WHERE rc.id = b.id) AS response_config,
            cd.label           AS day_label,
            cd.convention_date,
            sh.label           AS shift_label,
            sc.name            AS event_type_name,
            b.message_subject,
            b.message_body,
            b.year,
            b.created_by,
            b.created_at,
            COUNT(CASE
            WHEN i.revoked = 0
              OR i.revoked IS NULL
              THEN i.id END)
            AS volunteer_count
            FROM dbo.invitation_batches b
        LEFT JOIN dbo.invitation_batches pb ON pb.id = b.parent_batch_id
        LEFT JOIN dbo.convention_days cd ON cd.id = b.convention_day_id
        LEFT JOIN dbo.shifts sh           ON sh.id = b.shift_id
        LEFT JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
        LEFT JOIN dbo.invitations i       ON i.batch_id = b.id
        WHERE b.year   = @year
          AND b.active = 1
GROUP BY
            b.id, b.name, b.convention_day_id, b.shift_id,
            b.parent_batch_id, pb.name, b.response_needed,
            b.is_recruitment, b.message_type, b.respond_by,
            cd.label, cd.convention_date,
            sh.label, sc.name,
            b.message_subject, b.message_body,
            b.year, b.created_by, b.created_at
        ORDER BY
            COALESCE(b.parent_batch_id, b.id),
            b.parent_batch_id,
            b.created_at DESC;
    `,
        (req) => {
            req.input("year", sql.Int, year);
        },
    );

    return result.recordset || [];
}

/**
 * Fetch a single invitation batch by id with full context.
 *
 * @param {number} id
 * @returns {Promise<object|null>}
 */
export async function getInvitationBatch(id) {
    const result = await exec(
        `
SELECT
            b.id,
            b.name,
            b.convention_day_id,
            b.shift_id,
            b.parent_batch_id,
            pb.name            AS parent_name,
            b.response_needed,
            b.response_config,
            b.is_recruitment,
            b.message_type,
            b.respond_by,
            cd.label           AS day_label,
            cd.convention_date,
            cd.program_start,
            cd.program_end,
            sh.label           AS shift_label,
            sh.start_time      AS shift_start,
            sh.end_time        AS shift_end,
            sc.name            AS event_type_name,
            sc.color           AS event_type_color,
            b.message_subject,
            b.message_body,
            b.year,
            b.created_by,
            b.created_at,
            b.last_updated,
            (
                SELECT STRING_AGG(lt.name, ', ') WITHIN GROUP (ORDER BY lt.name)
                FROM dbo.schedule_assignments sa
                JOIN dbo.locations_tasks lt ON lt.id = sa.location_task_id
                WHERE sa.shift_id = sh.id
            )                  AS location_names,
            (
                SELECT TOP 1 lt.address
                FROM dbo.schedule_assignments sa
                JOIN dbo.locations_tasks lt ON lt.id = sa.location_task_id
                WHERE sa.shift_id = sh.id
                ORDER BY lt.name
            )                  AS location_address,
            (
                SELECT TOP 1 lt.maps_url
                FROM dbo.schedule_assignments sa
                JOIN dbo.locations_tasks lt ON lt.id = sa.location_task_id
                WHERE sa.shift_id = sh.id
                ORDER BY lt.name
            )                  AS location_maps_url,
            (
                SELECT COUNT(*)
                FROM dbo.schedule_assignments sa
                WHERE sa.shift_id = sh.id
            )                  AS location_count
        FROM dbo.invitation_batches b
        LEFT JOIN dbo.invitation_batches pb ON pb.id = b.parent_batch_id
        LEFT JOIN dbo.convention_days cd ON cd.id = b.convention_day_id
        LEFT JOIN dbo.shifts sh           ON sh.id = b.shift_id
        LEFT JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
        WHERE b.id = @id;
    `,
        (req) => {
            req.input("id", sql.Int, id);
        },
    );

    return result.recordset?.[0] || null;
}

/**
 * The event details a Campaign Center message can mention, for a convention
 * day and optionally one of its shifts, before any campaign exists (the
 * Review step's preview of a new campaign). Same columns as
 * getInvitationBatch's event part.
 *
 * @param {{ conventionDayId: number|null, shiftId?: number|null }} opts
 * @returns {Promise<import("./campaignMerge.js").MergeContext|null>}
 */
export async function getShiftMergeContext({ conventionDayId, shiftId = null }) {
    if (!conventionDayId) return null;
    const result = await exec(`
        SELECT
            cd.label          AS day_label,
            cd.convention_date,
            sh.label          AS shift_label,
            sh.start_time     AS shift_start,
            sh.end_time       AS shift_end,
            sc.name           AS event_type_name,
            (
                SELECT STRING_AGG(lt.name, ', ') WITHIN GROUP (ORDER BY lt.name)
                FROM dbo.schedule_assignments sa
                JOIN dbo.locations_tasks lt ON lt.id = sa.location_task_id
                WHERE sa.shift_id = sh.id
            )                 AS location_names,
            (
                SELECT TOP 1 lt.address
                FROM dbo.schedule_assignments sa
                JOIN dbo.locations_tasks lt ON lt.id = sa.location_task_id
                WHERE sa.shift_id = sh.id
                ORDER BY lt.name
            )                 AS location_address,
            (
                SELECT TOP 1 lt.maps_url
                FROM dbo.schedule_assignments sa
                JOIN dbo.locations_tasks lt ON lt.id = sa.location_task_id
                WHERE sa.shift_id = sh.id
                ORDER BY lt.name
            )                 AS location_maps_url,
            (
                SELECT COUNT(*)
                FROM dbo.schedule_assignments sa
                WHERE sa.shift_id = sh.id
            )                 AS location_count
        FROM dbo.convention_days cd
        LEFT JOIN dbo.shifts sh ON sh.id = @shiftId
        LEFT JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
        WHERE cd.id = @dayId;
    `, (req) => {
        req.input('dayId', sql.Int, conventionDayId);
        req.input('shiftId', sql.Int, shiftId || null);
    });
    return result.recordset?.[0] || null;
}

/**
 * Create a new invitation batch. Returns the new batch id.
 *
 * @param {{
 *   name: string,
 *   conventionDayId: number|null,
 *   shiftId: number|null,
 *   messageSubject: string|null,
*   messageBody: string,
 *   year: number,
 *   createdBy: string,
 *   parentBatchId?: number|null,
 *   responseNeeded?: boolean,
 *   messageType?: string,
 *   responseConfig?: object|null,
 *   isRecruitment?: boolean,   Yes/Maybe replies feed the Decently export
 *   respondBy?: string|null,   "Respond by" date (YYYY-MM-DD)
 * }} opts
 * @returns {Promise<number>}
 */
export async function createInvitationBatch({
    name,
    conventionDayId,
    shiftId,
    messageSubject,
    messageBody,
    year,
    createdBy,
    parentBatchId = null,
    responseNeeded = true,
    messageType = 'invitation',
    responseConfig = null,
    isRecruitment = false,
    respondBy = null,
}) {
    const result = await exec(`
        INSERT INTO dbo.invitation_batches
            (name, convention_day_id, shift_id, message_subject,
             message_body, year, created_by, parent_batch_id, response_needed, message_type,
             response_config, is_recruitment, respond_by)
        OUTPUT INSERTED.id
        VALUES
            (@name, @conventionDayId, @shiftId, @messageSubject,
             @messageBody, @year, @createdBy, @parentBatchId, @responseNeeded, @messageType,
             @responseConfig, @isRecruitment, @respondBy);
    `, (req) => {
        req.input('name', sql.NVarChar(150), name);
        req.input('conventionDayId', sql.Int, conventionDayId || null);
        req.input('shiftId', sql.Int, shiftId || null);
        req.input('messageSubject', sql.NVarChar(255), messageSubject || null);
        req.input('messageBody', sql.NVarChar(sql.MAX), messageBody);
        req.input('year', sql.Int, year);
        req.input('createdBy', sql.NVarChar(100), createdBy || null);
        req.input('parentBatchId', sql.Int, parentBatchId || null);
        req.input('responseNeeded', sql.Bit, responseNeeded ? 1 : 0);
        req.input('messageType', sql.NVarChar(20), ['invitation', 'alert', 'followup'].includes(messageType) ? messageType : 'invitation');
        req.input('responseConfig', sql.NVarChar(sql.MAX), responseConfig ? JSON.stringify(responseConfig) : null);
        req.input('isRecruitment', sql.Bit, isRecruitment && responseNeeded ? 1 : 0);
        req.input('respondBy', sql.Date, responseNeeded && respondBy ? respondBy : null);
    });

    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error('INSERT invitation_batches did not return id.');
    return id;
}

/**
 * Update an existing invitation batch's editable fields.
 *
 * `responseConfig` and `isRecruitment` are optional: when left undefined
 * the stored value is kept. (The Campaign Tracker's edit form does not
 * send responseConfig; writing null there used to wipe custom choices.)
 *
 * @param {{
 *   id:              number,
 *   name:            string,
 *   messageSubject:  string|null,
 *   messageBody:     string,
 *   parentBatchId:   number|null,
 *   responseNeeded:  boolean,
 *   active:          boolean,
 *   messageType?:    string,
 *   responseConfig?: object|null,   undefined = keep current
 *   isRecruitment?:  boolean,       undefined = keep current
 *   respondBy?:      string|null,   "Respond by" (YYYY-MM-DD); undefined = keep
 * }} opts
 * @returns {Promise<boolean>} true if a row was updated, false if not found.
 */
export async function updateInvitationBatch({
    id,
    name,
    messageSubject,
    messageBody,
    parentBatchId,
    responseNeeded,
    active,
    messageType = 'invitation',
    responseConfig = undefined,
    isRecruitment = undefined,
    respondBy = undefined,
}) {
    const result = await exec(`
        UPDATE dbo.invitation_batches
        SET
            name             = @name,
            message_subject  = @messageSubject,
            message_body     = @messageBody,
            parent_batch_id  = @parentBatchId,
            response_needed  = @responseNeeded,
            active           = @active,
            message_type     = @messageType,
            response_config  = CASE WHEN @keepResponseConfig = 1
                                    THEN response_config ELSE @responseConfig END,
            is_recruitment   = CASE WHEN @responseNeeded = 0 THEN 0
                                    WHEN @isRecruitment IS NULL THEN is_recruitment
                                    ELSE @isRecruitment END,
            respond_by       = CASE WHEN @responseNeeded = 0 THEN NULL
                                    WHEN @keepRespondBy = 1 THEN respond_by
                                    ELSE @respondBy END,
            last_updated     = SYSUTCDATETIME()
        WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, id);
        req.input('name', sql.NVarChar(150), name);
        req.input('messageSubject', sql.NVarChar(255), messageSubject || null);
        req.input('messageBody', sql.NVarChar(sql.MAX), messageBody);
        req.input('parentBatchId', sql.Int, parentBatchId || null);
        req.input('responseNeeded', sql.Bit, responseNeeded ? 1 : 0);
        req.input('active', sql.Bit, active ? 1 : 0);
        req.input('messageType', sql.NVarChar(20), ['invitation', 'alert', 'followup'].includes(messageType) ? messageType : 'invitation');
        req.input('keepResponseConfig', sql.Bit, responseConfig === undefined ? 1 : 0);
        req.input('responseConfig', sql.NVarChar(sql.MAX), responseConfig ? JSON.stringify(responseConfig) : null);
        req.input('isRecruitment', sql.Bit, isRecruitment === undefined ? null : (isRecruitment ? 1 : 0));
        req.input('keepRespondBy', sql.Bit, respondBy === undefined ? 1 : 0);
        req.input('respondBy', sql.Date, respondBy || null);
    });

    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Auto-generate a batch name from event context.
 * Falls back to "General Invite" if no event is linked.
 * Called server-side when the client sends suggestBatchName = true.
 *
 * @param {{
 *   dayLabel: string|null,
 *   conventionDate: Date|string|null,
 *   shiftLabel: string|null,
 *   eventTypeName: string|null,
 * }} context
 * @returns {string}
 */
export function suggestBatchName({ dayLabel, conventionDate, shiftLabel, eventTypeName } = {}) {
    if (!dayLabel) return 'General Invite';

    const datePart = conventionDate
        ? new Date(conventionDate).toLocaleDateString('en-US', {
            month: 'short', day: 'numeric', timeZone: 'UTC',
        })
        : null;

    const parts = [dayLabel];
    if (datePart) parts.push(datePart);
    if (eventTypeName) parts.push(eventTypeName);
    if (shiftLabel) parts.push(`(${shiftLabel})`);

    return parts.join(' · ');
}

// ============================================================
// INVITATION REVOCATION
// ============================================================

/**
 * Revoke a single invitation. Sets revoked = 1 and writes to the
 * revocation log.
 *
 * @param {number} invitationId
 * @param {string} revokedBy
 * @param {string|null} [notes]
 * @returns {Promise<boolean>} True if a row was updated.
 */
export async function revokeInvitation(invitationId, revokedBy, notes = null) {
    // Fetch volunteer_id and batch_id for the log
    const inv = await exec(`
        SELECT volunteer_id, batch_id FROM dbo.invitations WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, invitationId);
    });

    const row = inv.recordset?.[0];
    if (!row) return false;

    await exec(`
        UPDATE dbo.invitations
        SET revoked    = 1,
            revoked_at = SYSUTCDATETIME(),
            revoked_by = @revokedBy
        WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, invitationId);
        req.input('revokedBy', sql.NVarChar(100), revokedBy || null);
    });

    await exec(`
        INSERT INTO dbo.invitation_revocation_log
            (invitation_id, volunteer_id, batch_id, action, actioned_by, notes)
        VALUES
            (@invitationId, @volunteerId, @batchId, 'revoked', @actionedBy, @notes);
    `, (req) => {
        req.input('invitationId', sql.Int, invitationId);
        req.input('volunteerId', sql.Int, row.volunteer_id);
        req.input('batchId', sql.Int, row.batch_id || null);
        req.input('actionedBy', sql.NVarChar(100), revokedBy || null);
        req.input('notes', sql.NVarChar(500), notes || null);
    });

    return true;
}

/**
 * Reinstate a previously revoked invitation.
 * Clears revoked flag and writes a reinstatement entry to the log.
 *
 * @param {number} invitationId
 * @param {string} reinstatedBy
 * @param {string|null} [notes]
 * @returns {Promise<boolean>}
 */
export async function reinstateInvitation(invitationId, reinstatedBy, notes = null) {
    const inv = await exec(`
        SELECT volunteer_id, batch_id FROM dbo.invitations WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, invitationId);
    });

    const row = inv.recordset?.[0];
    if (!row) return false;

    await exec(`
        UPDATE dbo.invitations
        SET revoked    = 0,
            revoked_at = NULL,
            revoked_by = NULL
        WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, invitationId);
    });

    await exec(`
        INSERT INTO dbo.invitation_revocation_log
            (invitation_id, volunteer_id, batch_id, action, actioned_by, notes)
        VALUES
            (@invitationId, @volunteerId, @batchId, 'reinstated', @actionedBy, @notes);
    `, (req) => {
        req.input('invitationId', sql.Int, invitationId);
        req.input('volunteerId', sql.Int, row.volunteer_id);
        req.input('batchId', sql.Int, row.batch_id || null);
        req.input('actionedBy', sql.NVarChar(100), reinstatedBy || null);
        req.input('notes', sql.NVarChar(500), notes || null);
    });

    return true;
}

/**
 * Fetch the full revocation/reinstatement log for a single invitation.
 *
 * @param {number} invitationId
 * @returns {Promise<Array<{
 *   id: number,
 *   action: string,
 *   actioned_by: string|null,
 *   actioned_at: Date,
 *   notes: string|null
 * }>>}
 */
export async function getRevocationLog(invitationId) {
    const result = await exec(`
        SELECT id, action, actioned_by, actioned_at, notes
        FROM dbo.invitation_revocation_log
        WHERE invitation_id = @id
        ORDER BY actioned_at DESC;
    `, (req) => {
        req.input('id', sql.Int, invitationId);
    });

    return result.recordset || [];
}

// ============================================================
// SHIFTS — Invitable flag
// ============================================================

/**
 * Toggle the invitable flag on a shift.
 *
 * @param {number} id
 * @param {boolean} invitable
 * @returns {Promise<boolean>}
 */
export async function setShiftInvitable(id, invitable) {
    const result = await exec(`
        UPDATE dbo.shifts
        SET invitable = @invitable
        WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, id);
        req.input('invitable', sql.Bit, invitable ? 1 : 0);
    });

    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Fetch convention days with shifts filtered to invitable = 1 only.
 * Used by the Messaging Center event picker.
 * Days with no invitable shifts are still returned — the sessions/shifts
 * arrays will be empty so the UI can show an appropriate message.
 *
 * @param {number} year
 * @returns {Promise<Array<object>>}
 */
export async function getInvitableDaysWithShifts(year) {
    const result = await exec(`
        SELECT
            cd.id          AS day_id,
            cd.label       AS day_label,
            cd.convention_date,
            cd.program_start,
            cd.program_end,
            se.id          AS session_id,
            se.label       AS session_label,
            se.start_time  AS session_start,
            se.end_time    AS session_end,
            sh.id          AS shift_id,
            sh.label       AS shift_label,
            sh.start_time  AS shift_start,
            sh.end_time    AS shift_end,
            sc.name        AS event_type_name,
            sc.color       AS event_type_color
        FROM dbo.convention_days cd
        LEFT JOIN dbo.sessions se
            ON se.convention_day_id = cd.id
        LEFT JOIN dbo.shifts sh
            ON sh.session_id = se.id
           AND sh.invitable = 1
        LEFT JOIN dbo.scheduler_categories sc
            ON sc.id = sh.category_id
        WHERE cd.year = @year
        ORDER BY
            cd.convention_date,
            se.start_time,
            sh.start_time;
    `, (req) => {
        req.input('year', sql.Int, year);
    });

    const dayMap = new Map();

    for (const row of (result.recordset || [])) {
        if (!dayMap.has(row.day_id)) {
            dayMap.set(row.day_id, {
                id: row.day_id,
                label: row.day_label,
                convention_date: row.convention_date,
                program_start: row.program_start,
                program_end: row.program_end,
                sessions: new Map(),
            });
        }
        const day = dayMap.get(row.day_id);

        if (!row.session_id) continue;

        if (!day.sessions.has(row.session_id)) {
            day.sessions.set(row.session_id, {
                id: row.session_id,
                label: row.session_label,
                start_time: row.session_start,
                end_time: row.session_end,
                shifts: [],
            });
        }
        const session = day.sessions.get(row.session_id);

        if (!row.shift_id) continue;

        if (!session.shifts.some((s) => s.id === row.shift_id)) {
            session.shifts.push({
                id: row.shift_id,
                label: row.shift_label,
                start_time: row.shift_start,
                end_time: row.shift_end,
                event_type_name: row.event_type_name || '',
                event_type_color: row.event_type_color || null,
            });
        }
    }

    return Array.from(dayMap.values()).map((day) => ({
        ...day,
        sessions: Array.from(day.sessions.values()),
    }));
}

// ============================================================
// SMS OPT-IN / OPT-OUT
// ============================================================

/**
 * Stamp SMS opt-in on a volunteer record.
 * No-ops if already opted in this year — checks sms_opted_in_at
 * within the current calendar year.
 *
 * @param {number} volunteerId
 * @param {'rsvp'|'admin'|'webhook'} source
 * @returns {Promise<boolean>} True if the record was updated.
 */
export async function setVolunteerSmsOptIn(volunteerId, source) {
    const result = await exec(`
        UPDATE dbo.volunteer_in
        SET sms_opted_in        = 1,
            sms_opted_in_at     = SYSUTCDATETIME(),
            sms_opted_in_source = @source,
            sms_opted_out       = 0,
            sms_opted_out_at    = NULL
        WHERE id = @id
          AND (
              sms_opted_in = 0
              OR YEAR(sms_opted_in_at) < YEAR(SYSUTCDATETIME())
          )
          -- Answering an invitation never undoes a STOP: only the person
          -- texting START (or oversight, on request) does that.
          AND (@source <> 'rsvp' OR ISNULL(sms_opted_out, 0) = 0);
    `, (req) => {
        req.input('id', sql.Int, volunteerId);
        req.input('source', sql.NVarChar(100), source || 'admin');
    });

    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Handle a Twilio opt-out (STOP/UNSTOP/HELP) webhook event.
 *
 * - Logs the raw event to sms_opt_out_log
 * - If STOP: marks the matching volunteer opted out
 * - If UNSTOP (START): clears the opted-out flag and records consent
 * - Matches volunteer by phone digits (last 10)
 *
 * @param {{
 *   phone: string,
 *   eventType: 'STOP'|'UNSTOP'|'HELP',
 *   rawPayload: string,
 *   volunteerId?: number|null,   already matched by the caller
 * }} opts
 * @returns {Promise<void>}
 */
export async function handleSmsOptOutWebhook({ phone, eventType, rawPayload, volunteerId: knownId = null }) {
    const digits = (phone || '').replace(/\D/g, '').slice(-10);

    // Find the matching volunteer: stored numbers may hold spaces, dots,
    // brackets, dashes or a leading +1, so strip them all before comparing.
    let volunteerId = knownId;
    if (!volunteerId) {
        const volResult = await exec(`
            SELECT TOP 1 id
            FROM dbo.volunteer_in
            WHERE RIGHT(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(phone,
                        '-', ''), '(', ''), ')', ''), ' ', ''), '.', ''), '+', ''), 10) = @digits
              AND registration_status <> 'archived';
        `, (req) => {
            req.input('digits', sql.NVarChar(10), digits);
        });
        volunteerId = volResult.recordset?.[0]?.id || null;
    }

    // Log the event
    await exec(`
        INSERT INTO dbo.sms_opt_out_log
            (phone, volunteer_id, event_type, raw_payload)
        VALUES
            (@phone, @volunteerId, @eventType, @rawPayload);
    `, (req) => {
        req.input('phone', sql.NVarChar(50), phone);
        req.input('volunteerId', sql.Int, volunteerId);
        req.input('eventType', sql.NVarChar(20), eventType);
        req.input('rawPayload', sql.NVarChar(sql.MAX), rawPayload || null);
    });

    if (!volunteerId) return;

    if (eventType === 'STOP') {
        await exec(`
            UPDATE dbo.volunteer_in
            SET sms_opted_out    = 1,
                sms_opted_out_at = SYSUTCDATETIME(),
                sms_opted_in     = 0
            WHERE id = @id;
        `, (req) => {
            req.input('id', sql.Int, volunteerId);
        });
    } else if (eventType === 'UNSTOP') {
        // START / UNSTOP is the person asking for texts again: consent as
        // well as lifting the STOP.
        await exec(`
            UPDATE dbo.volunteer_in
            SET sms_opted_out       = 0,
                sms_opted_out_at    = NULL,
                sms_opted_in        = 1,
                sms_opted_in_at     = SYSUTCDATETIME(),
                sms_opted_in_source = 'webhook'
            WHERE id = @id;
        `, (req) => {
            req.input('id', sql.Int, volunteerId);
        });
    }
}

/**
 * Set a volunteer's SMS opt-out status manually (oversight use).
 * - optOut=true:  marks opted_out=1, opted_in=0 (mirrors Twilio STOP)
 * - optOut=false: clears opted_out, restores opted_in=1 (mirrors UNSTOP)
 *
 * @param {number}  volunteerId
 * @param {boolean} optOut  true to opt out, false to opt back in
 * @returns {Promise<boolean>} true if a row was updated
 */
export async function setVolunteerSmsOptOutManual(volunteerId, optOut) {
    const result = optOut
        ? await exec(`
            UPDATE dbo.volunteer_in
            SET sms_opted_out    = 1,
                sms_opted_out_at = SYSUTCDATETIME(),
                sms_opted_in     = 0
            WHERE id = @id;
          `, (req) => { req.input('id', sql.Int, volunteerId); })
        : await exec(`
            UPDATE dbo.volunteer_in
            SET sms_opted_out    = 0,
                sms_opted_out_at = NULL,
                sms_opted_in     = 1,
                sms_opted_in_at  = SYSUTCDATETIME(),
                sms_opted_in_source = 'admin'
            WHERE id = @id;
          `, (req) => { req.input('id', sql.Int, volunteerId); });

    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Fetch all active volunteers with their SMS opt-in/out status.
 * Used by the oversight SMS management tab.
 *
 * @returns {Promise<Array<{
 *   id:                   number,
 *   firstName:            string,
 *   lastName:             string,
 *   suffix:               string|null,
 *   phone:                string|null,
 *   smsCapable:           boolean,
 *   sms_opted_in:         boolean,
 *   sms_opted_in_at:      Date|null,
 *   sms_opted_in_source:  string|null,
 *   sms_opted_out:        boolean,
 *   sms_opted_out_at:     Date|null,
 * }>>}
 */
export async function getVolunteersForSmsManagement() {
    const result = await exec(`
        SELECT
            id,
            firstName,
            lastName,
            suffix,
            phone,
            smsCapable,
            sms_opted_in,
            sms_opted_in_at,
            sms_opted_in_source,
            sms_opted_out,
            sms_opted_out_at
        FROM dbo.volunteer_in
        WHERE registration_status NOT IN ('archived', 'deleted')
        ORDER BY lastName, firstName, suffix;
    `);
    return result.recordset || [];
}

// ============================================================
// SMS INBOUND — shift code reply handling
// ============================================================

/**
 * Find a volunteer by their phone number (last 10 digits match).
 * Used by the inbound SMS webhook to identify the sender.
 *
 * @param {string} rawPhone  E.164 or any format, e.g. "+15185550100"
 * @returns {Promise<{ id: number, smsCapable: boolean, sms_opted_out: boolean } | null>}
 */
export async function findVolunteerIdByPhone(rawPhone) {
    const digits = (rawPhone || '').replace(/\D/g, '').slice(-10);
    if (digits.length < 10) return null;

    const result = await exec(`
        SELECT TOP 1 id, smsCapable, sms_opted_out
        FROM dbo.volunteer_in
        WHERE RIGHT(REPLACE(REPLACE(REPLACE(phone, '-', ''), '(', ''), ')', ''), 10) = @digits
          AND registration_status <> 'archived';
    `, (req) => {
        req.input('digits', sql.NVarChar(10), digits);
    });

    const row = result.recordset?.[0];
    if (!row) return null;
    return { id: row.id, smsCapable: !!row.smsCapable, sms_opted_out: !!row.sms_opted_out };
}

/**
 * Find a volunteer's scheduled shift that matches a given SMS reply code.
 * Checks both shift_slot_assignments (scheduler) and invitations.
 * Returns the nearest future or same-day shift.
 *
 * @param {number} volunteerId
 * @param {string} smsCode  Uppercased code, e.g. "FRIN"
 * @returns {Promise<{
 *   shift_id: number,
 *   shift_label: string,
 *   sms_code: string,
 *   start_time: Date,
 *   end_time: Date,
 *   convention_day_id: number,
 *   session_id: number,
 *   convention_date: Date,
 * } | null>}
 */
export async function getVolunteerShiftByCode(volunteerId, smsCode) {
    const result = await exec(`
        SELECT TOP 1
            sh.id        AS shift_id,
            sh.label     AS shift_label,
            sh.sms_code,
            sh.start_time,
            sh.end_time,
            cd.id        AS convention_day_id,
            sess.id      AS session_id,
            cd.convention_date
        FROM (
            -- Via scheduler slot assignments
            SELECT sh2.id, sh2.label, sh2.sms_code, sh2.start_time, sh2.end_time,
                   cd2.id AS cdid, sess2.id AS sessid, cd2.convention_date
            FROM dbo.shift_slot_assignments ssa
            JOIN dbo.schedule_assignments sa2 ON sa2.id = ssa.schedule_assignment_id
            JOIN dbo.shifts sh2               ON sh2.id = sa2.shift_id
            JOIN dbo.sessions sess2           ON sess2.id = sh2.session_id
            JOIN dbo.convention_days cd2      ON cd2.id  = sess2.convention_day_id
            WHERE ssa.volunteer_id = @volunteerId
              AND UPPER(sh2.sms_code) = @code
              AND cd2.convention_date >= CAST(SYSUTCDATETIME() AS DATE)

            UNION

            -- Via invitations
            SELECT sh3.id, sh3.label, sh3.sms_code, sh3.start_time, sh3.end_time,
                   cd3.id, sess3.id, cd3.convention_date
            FROM dbo.invitations i
            JOIN dbo.shifts sh3      ON sh3.id   = i.shift_id
            JOIN dbo.sessions sess3  ON sess3.id = sh3.session_id
            JOIN dbo.convention_days cd3 ON cd3.id = sess3.convention_day_id
            WHERE i.volunteer_id = @volunteerId
              AND i.revoked = 0
              AND i.shift_id IS NOT NULL
              AND UPPER(sh3.sms_code) = @code
              AND cd3.convention_date >= CAST(SYSUTCDATETIME() AS DATE)
        ) AS combined(id, label, sms_code, start_time, end_time, cdid, sessid, convention_date)
        JOIN dbo.shifts sh   ON sh.id   = combined.id
        JOIN dbo.sessions sess ON sess.id = combined.sessid
        JOIN dbo.convention_days cd ON cd.id = combined.cdid
        ORDER BY combined.convention_date, combined.start_time;
    `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
        req.input('code', sql.NVarChar(8), smsCode.toUpperCase());
    });

    return result.recordset?.[0] || null;
}

/**
 * Find a volunteer's nearest upcoming or active shift on a given Eastern date.
 * Used for CHECK replies when the volunteer doesn't include a code.
 *
 * @param {number} volunteerId
 * @param {string} todayEastern  ISO date string e.g. "2026-08-08"
 * @returns {Promise<{
 *   shift_id: number,
 *   shift_label: string,
 *   sms_code: string | null,
 *   start_time: Date,
 *   end_time: Date,
 *   convention_day_id: number,
 *   session_id: number,
 *   convention_date: Date,
 * } | null>}
 */
export async function getVolunteerActiveShiftToday(volunteerId, todayEastern) {
    const result = await exec(`
        SELECT TOP 1
            sh.id        AS shift_id,
            sh.label     AS shift_label,
            sh.sms_code,
            sh.start_time,
            sh.end_time,
            cd.id        AS convention_day_id,
            sess.id      AS session_id,
            cd.convention_date
        FROM (
            SELECT sh2.id, sh2.start_time, cd2.id AS cdid, sess2.id AS sessid, cd2.convention_date
            FROM dbo.shift_slot_assignments ssa
            JOIN dbo.schedule_assignments sa2 ON sa2.id = ssa.schedule_assignment_id
            JOIN dbo.shifts sh2               ON sh2.id = sa2.shift_id
            JOIN dbo.sessions sess2           ON sess2.id = sh2.session_id
            JOIN dbo.convention_days cd2      ON cd2.id  = sess2.convention_day_id
            WHERE ssa.volunteer_id = @volunteerId
              AND CONVERT(DATE, cd2.convention_date) = @today

            UNION

            SELECT sh3.id, sh3.start_time, cd3.id, sess3.id, cd3.convention_date
            FROM dbo.invitations i
            JOIN dbo.shifts sh3      ON sh3.id   = i.shift_id
            JOIN dbo.sessions sess3  ON sess3.id = sh3.session_id
            JOIN dbo.convention_days cd3 ON cd3.id = sess3.convention_day_id
            WHERE i.volunteer_id = @volunteerId
              AND i.revoked = 0
              AND i.shift_id IS NOT NULL
              AND CONVERT(DATE, cd3.convention_date) = @today
        ) AS combined(id, start_time, cdid, sessid, convention_date)
        JOIN dbo.shifts sh     ON sh.id   = combined.id
        JOIN dbo.sessions sess ON sess.id = combined.sessid
        JOIN dbo.convention_days cd ON cd.id = combined.cdid
        ORDER BY combined.start_time;
    `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
        req.input('today', sql.Date, todayEastern);
    });

    return result.recordset?.[0] || null;
}

/**
 * Confirm a volunteer's RSVP for a shift via SMS reply code.
 * Updates their most recent unrevoked, unanswered invitation to response = 'yes'.
 * No-ops if already responded or no invitation exists.
 *
 * @param {number} volunteerId
 * @param {number} shiftId
 * @returns {Promise<boolean>} true if an invitation row was updated
 */
export async function confirmShiftRsvpBySms(volunteerId, shiftId) {
    const result = await exec(`
        UPDATE TOP(1) dbo.invitations
        SET response     = 'yes',
            responded_at = SYSUTCDATETIME()
        WHERE volunteer_id  = @volunteerId
          AND shift_id      = @shiftId
          AND revoked       = 0
          AND responded_at  IS NULL;
    `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
        req.input('shiftId', sql.Int, shiftId);
    });

    return (result.rowsAffected?.[0] ?? 0) > 0;
}

// ============================================================
// TRACKER — updated query with batch + revocation support
// ============================================================

/**
 * Fetch all invitations with volunteer name, batch context, event context,
 * and response/revocation status for the Invitation Tracker page.
 *
 * @param {{
 *   conventionDayId?: number|null,
 *   batchId?:         number|null,
 *   response?:        'yes'|'no'|'maybe'|'pending'|'all',
 *   includeRevoked?:  boolean
 * }} [filters={}]
 * @returns {Promise<Array<object>>}
 */
/**
 * Fetch invitations for the tracker page.
 *
 * Always collapses to one row per volunteer per campaign family using
 * ROW_NUMBER. A "family" is a parent batch plus all of its direct
 * follow-up children (identified via parent_batch_id). The winning row
 * for each volunteer within a family is selected by:
 *   1. Responded + not revoked (priority 0)
 *   2. Pending + not revoked  (priority 1)
 *   3. Revoked                (priority 2)
 *   … then most-recent invitation id as tiebreaker.
 *
 * The returned rows include `family_root_id` — the id of the root parent
 * batch for each invitation — so callers can filter or group by family.
 *
 * Optional filters:
 *  - `conventionDayId` — limit to invitations linked to a specific day
 *  - `batchId`         — limit to one campaign family (family_root_id = batchId)
 *  - `response`        — 'all' | 'pending' | 'yes' | 'no' | 'maybe'
 *  - `includeRevoked`  — when false, revoked rows are excluded from results
 *  - `year`            — 3.18.0: only campaigns of that convention year (the
 *                        family's root batch year); invitations with no
 *                        campaign are left out when it is given
 *
 * @param {{
 *   conventionDayId?: number|null,
 *   batchId?:         number|null,
 *   response?:        'all'|'pending'|'yes'|'no'|'maybe',
 *   includeRevoked?:  boolean,
 *   year?:            number|null,
 * }} [opts]
 * @returns {Promise<Array<object>>}
 */
export async function getInvitationsForTracker({
    conventionDayId = null,
    batchId = null,
    response = 'all',
    includeRevoked = true,
    year = null,
} = {}) {

    const filters = [];
    if (conventionDayId) filters.push('fr.convention_day_id = @dayId');
    if (batchId) filters.push('fr.family_root_id = @batchId');
    if (Number.isInteger(year)) {
        filters.push(`EXISTS (SELECT 1 FROM dbo.invitation_batches rb
                              WHERE rb.id = fr.family_root_id AND rb.year = @year)`);
    }
    if (!includeRevoked) filters.push('fr.revoked = 0');
    if (response === 'pending') filters.push('fr.responded_at IS NULL AND fr.revoked = 0');
    else if (response === 'yes') filters.push("fr.response = 'yes'");
    else if (response === 'no') filters.push("fr.response = 'no'");
    else if (response === 'maybe') filters.push("fr.response = 'maybe'");

    const whereClause = 'WHERE fr.rn = 1'
        + (filters.length > 0 ? ' AND ' + filters.join(' AND ') : '');

    const result = await exec(`
        WITH family_ranked AS (
            SELECT
                i.id,
                i.volunteer_id,
                i.batch_id,
                i.token,
                i.sent_at,
                i.channel,
                i.message_subject,
                i.responded_at,
                i.response,
                i.sent_by,
                i.revoked,
                i.revoked_at,
                i.revoked_by,
                i.opted_in_at,
                i.last_reminded_at,
                i.reminder_count,
                i.last_reminded_channel,
                i.convention_day_id,
                i.shift_id,
                i.response_other,
                i.previous_response,
                i.response_changed_at,
                i.response_change_count,
                i.response_source,
                COALESCE(b.parent_batch_id, i.batch_id) AS family_root_id,
                ROW_NUMBER() OVER (
                    PARTITION BY i.volunteer_id,
                                 COALESCE(b.parent_batch_id, i.batch_id)
                    ORDER BY
                        CASE
                            WHEN i.revoked = 1          THEN 2
                            WHEN i.response IS NOT NULL THEN 0
                            ELSE                             1
                        END,
                        i.id DESC
                ) AS rn
            FROM dbo.invitations i
            LEFT JOIN dbo.invitation_batches b ON b.id = i.batch_id
        )
        SELECT
            fr.id,
            fr.volunteer_id,
            fr.batch_id,
            fr.token,
            fr.sent_at,
            fr.channel,
            fr.message_subject,
            
            fr.responded_at,
            fr.response,
            fr.sent_by,
            fr.revoked,
            fr.revoked_at,
            fr.revoked_by,
            fr.opted_in_at,
            fr.last_reminded_at,
            fr.reminder_count,
            fr.last_reminded_channel,
            fr.convention_day_id,
            fr.shift_id,
            fr.family_root_id,
            v.firstName,
            v.lastName,
            v.gender,
            v.registration_status   AS volunteer_status,
            b.name                  AS batch_name,
            b.message_type          AS batch_message_type,
            b.response_needed,
            b.parent_batch_id,
            b.response_config,
            fr.response_other,
            fr.previous_response,
            fr.response_changed_at,
            fr.response_change_count,
            fr.response_source,
            cd.label                AS day_label,
            cd.convention_date,
            sh.label                AS shift_label,
            sh.start_time           AS shift_start,
            sh.end_time             AS shift_end,
            sc.name                 AS event_type_name,
            sc.color                AS event_type_color
        FROM family_ranked fr
        INNER JOIN dbo.volunteer_in v
            ON v.id = fr.volunteer_id
        LEFT JOIN dbo.invitation_batches b
            ON b.id = fr.batch_id
        LEFT JOIN dbo.convention_days cd
            ON cd.id = fr.convention_day_id
        LEFT JOIN dbo.shifts sh
            ON sh.id = fr.shift_id
        LEFT JOIN dbo.scheduler_categories sc
            ON sc.id = sh.category_id
        ${whereClause}
        ORDER BY fr.sent_at DESC;
    `, (req) => {
        if (conventionDayId) req.input('dayId', sql.Int, conventionDayId);
        if (batchId) req.input('batchId', sql.Int, batchId);
        if (Number.isInteger(year)) req.input('year', sql.Int, year);
    });

    return result.recordset || [];
}

/**
 * Check whether a volunteer's profile is complete and, if so, promote their
 * registration_status from 'draft' to 'completed'.
 *
 * Only acts on records currently in 'draft' status — completed/archived records
 * are untouched. Safe to call on every oversight edit without side-effects.
 *
 * @param {number} id       - Volunteer's primary key.
 * @param {string} editedBy - Email/identifier of the actor triggering the check.
 * @returns {Promise<{ promoted: boolean, missing: string[] }>}
 */
export async function promoteIfComplete(id, editedBy) {
    const volunteer = await getVolunteerById(id);

    if (!volunteer) return { promoted: false, missing: ['Volunteer not found'] };
    if (volunteer.registration_status !== 'draft') return { promoted: false, missing: [] };

    const { complete, missing } = isProfileComplete(volunteer);
    if (!complete) return { promoted: false, missing };

    await exec(
        `UPDATE dbo.volunteer_in
         SET registration_status = 'completed',
             registration_completed_at = COALESCE(registration_completed_at, SYSUTCDATETIME()),
             last_updated        = SYSUTCDATETIME(),
             edited_by           = @editedBy
         WHERE id = @id
           AND registration_status = 'draft';`,
        (req) => {
            req.input('id', sql.Int, id);
            req.input('editedBy', sql.NVarChar(100), editedBy || 'system');
        },
    );

    return { promoted: true, missing: [] };
}

/**
 * Fetch all non-archived volunteers with the fields needed for the
 * Volunteer Application Status report.
 *
 * Returns completed and draft records. Archived records are excluded.
 * The caller is responsible for attaching completeness data via isProfileComplete().
 *
 * @returns {Promise<Array<{
 *   id: number,
 *   firstName: string|null,
 *   lastName: string|null,
 *   suffix: string|null,
 *   email: string|null,
 *   phone: string|null,
 *   gender: string|null,
 *   dobirth: Date|null,
 *   stamina: number|null,
 *   congregation: string|null,
 *   registration_status: string,
 *   accountType: string|null,
 *   active_current_year: boolean,
 *   last_updated: Date|null,
 * }>>}
 */
export async function getVolunteerReportRows() {
    const result = await exec(`
        SELECT
            v.id,
            v.firstName,
            v.lastName,
            v.suffix,
            v.email,
            v.phone,
            v.gender,
            v.dobirth,
            v.stamina,
            v.congregation,
            v.registration_status,
            v.accountType,
            m.active_current_year,
            v.last_updated
        FROM dbo.volunteer_in v
        JOIN dbo.department_members m
          ON m.volunteer_id = v.id AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
        WHERE v.registration_status <> 'archived'
        ORDER BY v.lastName, v.firstName, v.suffix;
    `);
    return result.recordset || [];
}
// ============================================================
// MY ACCOUNT — RSVP History
// ============================================================

/**
 * Fetch a volunteer's invitation history for the current convention year.
 * One row per invitation. "Last Date Sent" is the reminder date if the
 * volunteer was reminded, otherwise the original sent_at.
 *
 * @param {number} volunteerId
 * @param {number} year
 * @returns {Promise<Array<{
 *   invitation_id:     number,
 *   convention_day_id: number|null,
 *   day_label:         string|null,
 *   convention_date:   Date|null,
 *   shift_id:          number|null,
 *   shift_label:       string|null,
 *   shift_start:       Date|null,
 *   shift_end:         Date|null,
 *   event_type_name:   string|null,
 *   event_type_color:  string|null,
 *   channel:           string,
 *   response:          string|null,
 *   responded_at:      Date|null,
 *   last_sent_at:      Date,
 *   revoked:           boolean,
 * }>>}
 */
export async function getVolunteerRsvpHistory(volunteerId, year) {
    const result = await exec(`
        SELECT
            i.id                                           AS invitation_id,
            i.convention_day_id,
            cd.label                                       AS day_label,
            cd.convention_date,
            i.shift_id,
            sh.label                                       AS shift_label,
            sh.start_time                                  AS shift_start,
            sh.end_time                                    AS shift_end,
            sc.name                                        AS event_type_name,
            sc.color                                       AS event_type_color,
            i.channel,
            i.response,
            i.responded_at,
            COALESCE(i.last_reminded_at, i.sent_at)       AS last_sent_at,
            CAST(i.revoked AS BIT)                         AS revoked
        FROM dbo.invitations i
        LEFT JOIN dbo.convention_days cd  ON cd.id = i.convention_day_id
        LEFT JOIN dbo.shifts sh           ON sh.id = i.shift_id
        LEFT JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
        WHERE i.volunteer_id = @volunteerId
          AND YEAR(cd.convention_date) = @year
        ORDER BY cd.convention_date, sh.start_time;
    `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
        req.input('year', sql.Int, year);
    });

    return (result.recordset || []).map((r) => ({
        invitation_id: r.invitation_id,
        convention_day_id: r.convention_day_id ?? null,
        day_label: r.day_label || null,
        convention_date: r.convention_date || null,
        shift_id: r.shift_id ?? null,
        shift_label: r.shift_label || null,
        shift_start: r.shift_start || null,
        shift_end: r.shift_end || null,
        event_type_name: r.event_type_name || null,
        event_type_color: r.event_type_color || null,
        channel: r.channel || '',
        response: r.response || null,
        responded_at: r.responded_at || null,
        last_sent_at: r.last_sent_at || null,
        revoked: !!r.revoked,
    }));
}
/**
 * A volunteer's invitations in the year's campaigns, for Edit Volunteer's
 * Convention Invitations panel, newest first: each campaign's name and
 * answers, the answer given and any change to it. Includes campaigns with
 * no convention day (getVolunteerRsvpHistory only lists those with one).
 * Runs in the caller's department scope, so it lists that department's
 * campaigns.
 *
 * @param {number} volunteerId
 * @param {number} year
 * @returns {Promise<Array<{
 *   invitation_id: number, batch_name: string|null, parent_name: string|null,
 *   day_label: string|null, convention_date: Date|null, shift_label: string|null,
 *   response_needed: boolean, response_config: string|null,
 *   response: string|null, response_other: string|null, responded_at: Date|null,
 *   response_source: string|null, previous_response: string|null,
 *   response_changed_at: Date|null, last_sent_at: Date, revoked: boolean,
 * }>>}
 */
export async function getVolunteerCampaignAnswers(volunteerId, year) {
    const result = await exec(`
        SELECT i.id AS invitation_id, b.name AS batch_name, pb.name AS parent_name,
               cd.label AS day_label, cd.convention_date, sh.label AS shift_label,
               CAST(ISNULL(b.response_needed, 1) AS BIT) AS response_needed,
               b.response_config, i.response, i.response_other, i.responded_at,
               i.response_source, i.previous_response, i.response_changed_at,
               COALESCE(i.last_reminded_at, i.sent_at) AS last_sent_at,
               CAST(ISNULL(i.revoked, 0) AS BIT) AS revoked
        FROM dbo.invitations i
        JOIN dbo.invitation_batches b ON b.id = i.batch_id
        LEFT JOIN dbo.invitation_batches pb ON pb.id = b.parent_batch_id
        LEFT JOIN dbo.convention_days cd ON cd.id = COALESCE(i.convention_day_id, b.convention_day_id)
        LEFT JOIN dbo.shifts sh ON sh.id = COALESCE(i.shift_id, b.shift_id)
        WHERE i.volunteer_id = @volunteerId
          AND b.year = @year
          AND b.active = 1
        ORDER BY COALESCE(i.last_reminded_at, i.sent_at) DESC, i.id DESC;
    `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
        req.input('year', sql.Int, year);
    });
    return (result.recordset || []).map((r) => ({
        ...r,
        response_needed: !!r.response_needed,
        revoked: !!r.revoked,
    }));
}

// ============================================================
// ATTENDANCE
// ============================================================

/**
 * Fetch the full volunteer list for a shift's check-in view.
 *
 * Returns two populations merged into one ordered list:
 *  1. Invited volunteers (from invitations for this shift) with their
 *     RSVP response and existing attendance record if any.
 *  2. Walk-ins (attendance rows with walk_in=1 that have no matching
 *     invitation for this shift).
 *
 * @param {number} shiftId
 * @returns {Promise<Array<{
 *   volunteer_id:    number,
 *   firstName:       string,
 *   lastName:        string,
 *   gender:          string|null,
 *   rsvp_response:   string|null,
 *   invite_channel:  string|null,
 *   attendance_id:   number|null,
 *   attended:        boolean,
 *   notes:           string|null,
 *   recorded_by:     string|null,
 *   recorded_at:     Date|null,
 *   walk_in:         boolean
 * }>>}
 */
export async function getShiftAttendanceData(shiftId) {
    const result = await exec(`
        -- RSVP info, deduplicated across campaigns (responded rows first,
        -- then most recent by id, so follow-up campaigns don't win over
        -- an actual response).
        WITH ranked_invites AS (
            SELECT
                volunteer_id,
                response,
                channel,
                ROW_NUMBER() OVER (
                    PARTITION BY volunteer_id
                    ORDER BY
                        CASE WHEN response IS NOT NULL THEN 0 ELSE 1 END,
                        id DESC
                ) AS rn
            FROM dbo.invitations
            WHERE shift_id = @shiftId
              AND revoked   = 0
        ),
        -- Who's actually expected for this shift. Primary source is the
        -- Scheduler's shift_slot_assignments (the current assignment
        -- mechanism); campaign invitations are unioned in too since a
        -- volunteer can be invited without yet holding a Scheduler slot.
        expected AS (
            SELECT DISTINCT ssa.volunteer_id
            FROM dbo.shift_slot_assignments ssa
            JOIN dbo.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
            WHERE sa.shift_id = @shiftId

            UNION

            SELECT volunteer_id
            FROM dbo.invitations
            WHERE shift_id = @shiftId
              AND revoked   = 0
        )
        SELECT
            v.id            AS volunteer_id,
            v.firstName,
            v.lastName,
            v.gender,
            ri.response     AS rsvp_response,
            ri.channel      AS invite_channel,
            a.id            AS attendance_id,
            CAST(COALESCE(a.attended, 0) AS BIT) AS attended,
            a.notes,
            a.recorded_by,
            a.recorded_at,
            CAST(0 AS BIT)  AS walk_in
        FROM expected e
        INNER JOIN dbo.volunteer_in v ON v.id = e.volunteer_id
        LEFT JOIN ranked_invites ri
            ON ri.volunteer_id = e.volunteer_id
           AND ri.rn = 1
        LEFT JOIN dbo.attendance a
            ON a.volunteer_id = e.volunteer_id
           AND a.shift_id     = @shiftId

        UNION ALL

        -- Walk-ins: attendance rows with no matching Scheduler slot or invitation
        SELECT
            v.id            AS volunteer_id,
            v.firstName,
            v.lastName,
            v.gender,
            NULL            AS rsvp_response,
            NULL            AS invite_channel,
            a.id            AS attendance_id,
            a.attended,
            a.notes,
            a.recorded_by,
            a.recorded_at,
            CAST(1 AS BIT)  AS walk_in
        FROM dbo.attendance a
        INNER JOIN dbo.volunteer_in v
            ON v.id = a.volunteer_id
        WHERE a.shift_id = @shiftId
          AND a.walk_in  = 1
          AND NOT EXISTS (
              SELECT 1
              FROM dbo.shift_slot_assignments ssa2
              JOIN dbo.schedule_assignments sa2 ON sa2.id = ssa2.schedule_assignment_id
              WHERE sa2.shift_id     = @shiftId
                AND ssa2.volunteer_id = a.volunteer_id
          )
          AND NOT EXISTS (
              SELECT 1
              FROM dbo.invitations i2
              WHERE i2.volunteer_id = a.volunteer_id
                AND i2.shift_id    = @shiftId
                AND i2.revoked     = 0
          )

        ORDER BY lastName, firstName;
    `, (req) => {
        req.input('shiftId', sql.Int, shiftId);
    });

    return (result.recordset || []).map((r) => ({
        volunteer_id: r.volunteer_id,
        firstName: r.firstName || '',
        lastName: r.lastName || '',
        rsvp_response: r.rsvp_response || null,
        invite_channel: r.invite_channel || null,
        attendance_id: r.attendance_id ?? null,
        attended: !!r.attended,
        notes: r.notes || null,
        recorded_by: r.recorded_by || null,
        recorded_at: r.recorded_at || null,
        walk_in: !!r.walk_in,
    }));
}

/**
 * Fetch the volunteer list for a day-level check-in (no shift granularity).
 * Used when a convention day has no shifts defined.
 *
 * Returns invited volunteers (invitations linked to this day with no shift)
 * plus any walk-ins recorded directly against the day.
 *
 * @param {number} dayId
 * @returns {Promise<Array<{
 *   volunteer_id:    number,
 *   firstName:       string,
 *   lastName:        string,
 *   gender:          string|null,
 *   rsvp_response:   string|null,
 *   invite_channel:  string|null,
 *   attendance_id:   number|null,
 *   attended:        boolean,
 *   notes:           string|null,
 *   recorded_by:     string|null,
 *   recorded_at:     Date|null,
 *   walk_in:         boolean
 * }>>}
 */
export async function getAttendanceDayData(dayId) {
    const result = await exec(`
        -- Volunteers invited to this day (deduplicated across campaigns)
        WITH ranked_invites AS (
            SELECT
                volunteer_id,
                response,
                channel,
                ROW_NUMBER() OVER (
                    PARTITION BY volunteer_id
                    ORDER BY
                        CASE WHEN response IS NOT NULL THEN 0 ELSE 1 END,
                        id DESC
                ) AS rn
            FROM dbo.invitations
            WHERE convention_day_id = @dayId
              AND shift_id          IS NULL
              AND revoked            = 0
        )
        SELECT
            v.id            AS volunteer_id,
            v.firstName,
            v.lastName,
            v.gender,
            ri.response     AS rsvp_response,
            ri.channel      AS invite_channel,
            a.id            AS attendance_id,
            CAST(COALESCE(a.attended, 0) AS BIT) AS attended,
            a.notes,
            a.recorded_by,
            a.recorded_at,
            CAST(0 AS BIT)  AS walk_in
        FROM ranked_invites ri
        INNER JOIN dbo.volunteer_in v ON v.id = ri.volunteer_id
        LEFT JOIN dbo.attendance a
            ON a.volunteer_id      = ri.volunteer_id
           AND a.convention_day_id = @dayId
           AND a.shift_id          IS NULL
        WHERE ri.rn = 1

        UNION ALL

        -- Walk-ins recorded directly against the day
        SELECT
            v.id            AS volunteer_id,
            v.firstName,
            v.lastName,
            v.gender,
            NULL            AS rsvp_response,
            NULL            AS invite_channel,
            a.id            AS attendance_id,
            a.attended,
            a.notes,
            a.recorded_by,
            a.recorded_at,
            CAST(1 AS BIT)  AS walk_in
        FROM dbo.attendance a
        INNER JOIN dbo.volunteer_in v
            ON v.id = a.volunteer_id
        WHERE a.convention_day_id = @dayId
          AND a.shift_id          IS NULL
          AND a.walk_in            = 1
          AND NOT EXISTS (
              SELECT 1
              FROM dbo.invitations i2
              WHERE i2.volunteer_id      = a.volunteer_id
                AND i2.convention_day_id = @dayId
                AND i2.shift_id          IS NULL
                AND i2.revoked           = 0
          )

        ORDER BY lastName, firstName;
    `, (req) => {
        req.input('dayId', sql.Int, dayId);
    });

    return (result.recordset || []).map((r) => ({
        volunteer_id: r.volunteer_id,
        firstName: r.firstName || '',
        lastName: r.lastName || '',
        rsvp_response: r.rsvp_response || null,
        invite_channel: r.invite_channel || null,
        attendance_id: r.attendance_id ?? null,
        attended: !!r.attended,
        notes: r.notes || null,
        recorded_by: r.recorded_by || null,
        recorded_at: r.recorded_at || null,
        walk_in: !!r.walk_in,
    }));
}

/**
 * Insert or update a single attendance record.
 * Matches on (volunteer_id, shift_id) — the unique constraint guarantees
 * at most one row per volunteer per shift.
 *
 * @param {{
 *   volunteerId:      number,
 *   conventionDayId:  number,
 *   sessionId:        number|null,
 *   shiftId:          number,
 *   attended:         boolean,
 *   notes?:           string|null,
 *   recordedBy?:      string|null,
 *   walkIn?:          boolean
 * }} params
 * @returns {Promise<void>}
 */
export async function upsertAttendance({
    volunteerId,
    conventionDayId,
    sessionId,
    shiftId,
    attended,
    notes = null,
    recordedBy = null,
    walkIn = false,
}) {
    await exec(`
        MERGE dbo.attendance AS target
        USING (SELECT @volunteerId AS volunteer_id, @shiftId AS shift_id, @conventionDayId AS convention_day_id) AS source
            ON target.volunteer_id = source.volunteer_id
           AND (
               (source.shift_id IS NOT NULL AND target.shift_id = source.shift_id)
               OR
               (source.shift_id IS NULL AND target.shift_id IS NULL AND target.convention_day_id = source.convention_day_id)
           )
        WHEN MATCHED THEN
            UPDATE SET
                attended    = @attended,
                notes       = @notes,
                recorded_by = @recordedBy,
                recorded_at = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN
            INSERT (volunteer_id, convention_day_id, session_id, shift_id,
                    attended, notes, recorded_by, walk_in)
            VALUES (@volunteerId, @conventionDayId, @sessionId, @shiftId,
                    @attended, @notes, @recordedBy, @walkIn);
    `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
        req.input('conventionDayId', sql.Int, conventionDayId);
        req.input('sessionId', sql.Int, sessionId || null);
        req.input('shiftId', sql.Int, shiftId ?? null);
        req.input('attended', sql.Bit, attended ? 1 : 0);
        req.input('notes', sql.NVarChar(1000), notes || null);
        req.input('recordedBy', sql.NVarChar(200), recordedBy || null);
        req.input('walkIn', sql.Bit, walkIn ? 1 : 0);
    });
}

/**
 * Fetch all shifts for a convention day with per-shift attendance stats.
 * Used by the attendance report page to build its accordion.
 *
 * "Expected" volunteers are computed the same way as getShiftAttendanceData():
 * the Scheduler's shift_slot_assignments is the primary source, with campaign
 * invitations unioned in, since a volunteer can hold a Scheduler slot without
 * ever having been sent a formal invitation. invited_count/no_show_count are
 * driven off this combined set rather than dbo.invitations alone.
 *
 * @param {number} dayId
 * @returns {Promise<Array<{
 *   shift_id:         number,
 *   shift_label:      string,
 *   shift_start:      Date,
 *   shift_end:        Date,
 *   event_type_name:  string|null,
 *   event_type_color: string|null,
 *   session_id:       number,
 *   session_label:    string,
 *   invited_count:    number,
 *   rsvp_yes_count:   number,
 *   attended_count:   number,
 *   no_show_count:    number
 * }>>}
 */
export async function getAttendanceReportForDay(dayId) {
    const result = await exec(
        `
        SELECT
            sh.id                                                       AS shift_id,
            sh.label                                                    AS shift_label,
            sh.start_time                                               AS shift_start,
            sh.end_time                                                 AS shift_end,
            sc.name                                                     AS event_type_name,
            sc.color                                                     AS event_type_color,
            se.id                                                       AS session_id,
            se.label                                                    AS session_label,
            COUNT(DISTINCT e.volunteer_id)                              AS invited_count,
            COUNT(DISTINCT CASE WHEN i.response = 'yes'
                                THEN i.volunteer_id END)                AS rsvp_yes_count,
            COUNT(DISTINCT CASE WHEN a.attended = 1
                                THEN a.volunteer_id END)                AS attended_count,
            COUNT(DISTINCT CASE
                WHEN e.volunteer_id IS NOT NULL
                 AND COALESCE(a.attended, 0) = 0
                 AND COALESCE(i.response, '') <> 'no'
                THEN e.volunteer_id END)                                AS no_show_count
        FROM dbo.shifts sh
        INNER JOIN dbo.sessions se
            ON se.id = sh.session_id
        LEFT JOIN dbo.scheduler_categories sc
            ON sc.id = sh.category_id
        LEFT JOIN (
            -- Who's actually expected for this shift — Scheduler slot
            -- assignments primary, campaign invitations unioned in.
            -- Mirrors the "expected" CTE in getShiftAttendanceData().
            SELECT DISTINCT ssa.volunteer_id, sa.shift_id
            FROM dbo.shift_slot_assignments ssa
            JOIN dbo.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id

            UNION

            SELECT volunteer_id, shift_id
            FROM dbo.invitations
            WHERE revoked = 0
        ) e ON e.shift_id = sh.id
        LEFT JOIN dbo.invitations i
            ON i.shift_id      = sh.id
           AND i.revoked       = 0
           AND i.volunteer_id  = e.volunteer_id
        LEFT JOIN dbo.attendance a
            ON a.shift_id      = sh.id
           AND a.volunteer_id  = e.volunteer_id
        WHERE se.convention_day_id = @dayId
        GROUP BY
            sh.id, sh.label, sh.start_time, sh.end_time,
            sc.name, sc.color, se.id, se.label, se.start_time
        ORDER BY se.start_time, sh.start_time;
    `,
        (req) => {
            req.input("dayId", sql.Int, dayId);
        },
    );

    return (result.recordset || []).map((r) => ({
        shift_id: r.shift_id,
        shift_label: r.shift_label || '',
        shift_start: r.shift_start,
        shift_end: r.shift_end,
        event_type_name: r.event_type_name || null,
        event_type_color: r.event_type_color || null,
        session_id: r.session_id,
        session_label: r.session_label || '',
        invited_count: r.invited_count || 0,
        rsvp_yes_count: r.rsvp_yes_count || 0,
        attended_count: r.attended_count || 0,
        no_show_count: r.no_show_count || 0,
    }));
}

// ============================================================
// SCHEDULER — Blackouts
// ============================================================

/**
 * Fetch all blackout windows for a convention day.
 * Used on day load to pre-populate the conflict tracker.
 *
 * @param {number} dayId
 * @returns {Promise<Array<{id:number, volunteer_id:number, start_mins:number, end_mins:number, reason:string|null}>>}
 */
export async function getBlackoutsForDay(dayId) {
    const result = await exec(`
        SELECT id, volunteer_id, start_mins, end_mins, reason
        FROM dbo.volunteer_blackouts
        WHERE convention_day_id = @dayId
        ORDER BY volunteer_id, start_mins;
    `, (req) => {
        req.input('dayId', sql.Int, dayId);
    });
    return result.recordset || [];
}

/**
 * Fetch blackout windows for one volunteer on a convention day.
 * Used by the Manage Blackouts panel.
 *
 * @param {number} volunteerId
 * @param {number} dayId
 * @returns {Promise<Array<{id:number, volunteer_id:number, start_mins:number, end_mins:number, reason:string|null}>>}
 */
export async function getBlackoutsForVolunteer(volunteerId, dayId) {
    const result = await exec(`
        SELECT id, volunteer_id, start_mins, end_mins, reason
        FROM dbo.volunteer_blackouts
        WHERE volunteer_id = @volunteerId
          AND convention_day_id = @dayId
        ORDER BY start_mins;
    `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
        req.input('dayId', sql.Int, dayId);
    });
    return result.recordset || [];
}

/**
 * Create a blackout window for a volunteer on a convention day.
 *
 * @param {{
 *   volunteerId:     number,
 *   conventionDayId: number,
 *   startMins:       number,
 *   endMins:         number,
 *   reason?:         string|null,
 *   createdBy?:      string|null
 * }} params
 * @returns {Promise<number>} The new blackout id.
 */
export async function createBlackout({ volunteerId, conventionDayId, startMins, endMins, reason = null, createdBy = null }) {
    const result = await exec(`
        INSERT INTO dbo.volunteer_blackouts
            (volunteer_id, convention_day_id, start_mins, end_mins, reason, created_by)
        OUTPUT INSERTED.id
        VALUES (@volunteerId, @conventionDayId, @startMins, @endMins, @reason, @createdBy);
    `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
        req.input('conventionDayId', sql.Int, conventionDayId);
        req.input('startMins', sql.Int, startMins);
        req.input('endMins', sql.Int, endMins);
        req.input('reason', sql.NVarChar(200), reason || null);
        req.input('createdBy', sql.NVarChar(200), createdBy || null);
    });
    return result.recordset?.[0]?.id;
}

/**
 * Delete a blackout window by id.
 *
 * @param {number} id
 * @returns {Promise<boolean>} True if a row was deleted.
 */
export async function deleteBlackout(id) {
    const result = await exec(`
        DELETE FROM dbo.volunteer_blackouts WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, id);
    });
    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Return the full day → session → shift tree for the blackout picker.
 * Times are pre-converted to minutes-from-midnight so the client
 * never has to parse mssql epoch-anchored Date objects.
 * Only non-meeting shifts with an assigned scheduler category are included.
 *
 * @param {number} year
 * @returns {Promise<Array<{
 *   dayId:    number,
 *   dayLabel: string,
 *   sessions: Array<{
 *     sessionId:           number,
 *     sessionLabel:        string,
 *     startMins:           number|null,
 *     endMins:             number|null,
 *     firstShiftStartMins: number|null,
 *     shifts: Array<{
 *       shiftId:    number,
 *       shiftLabel: string,
 *       deptKey:    string|null,
 *       startMins:  number|null,
 *       endMins:    number|null,
 *     }>,
 *   }>,
 * }>>}
 */
export async function getBlackoutPickerData(year) {
    const result = await exec(`
        SELECT
            cd.id          AS dayId,
            cd.label       AS dayLabel,
            s.id           AS sessionId,
            s.label        AS sessionLabel,
            s.start_time   AS sessionStart,
            s.end_time     AS sessionEnd,
            sh.id          AS shiftId,
            sh.label       AS shiftLabel,
            sh.start_time  AS shiftStart,
            sh.end_time    AS shiftEnd,
            sc.dept_key    AS deptKey
        FROM dbo.convention_days cd
        JOIN dbo.sessions s
            ON s.convention_day_id = cd.id
        LEFT JOIN dbo.shifts sh
            ON  sh.session_id   = s.id
            AND sh.is_meeting   = 0
            AND sh.category_id IS NOT NULL
        LEFT JOIN dbo.scheduler_categories sc
            ON sc.id = sh.category_id
        WHERE cd.year = @year
        ORDER BY cd.id, s.start_time, sh.start_time;
    `, (req) => {
        req.input('year', sql.Int, year);
    });

    const rows = result.recordset || [];

    /** @param {Date|null} t  @returns {number|null} */
    const toMins = (t) => (t instanceof Date)
        ? t.getUTCHours() * 60 + t.getUTCMinutes()
        : null;

    /** @type {Map<number, { dayId: number, dayLabel: string, sessions: Map<number, object> }>} */
    const dayMap = new Map();

    for (const r of rows) {
        if (!dayMap.has(r.dayId)) {
            dayMap.set(r.dayId, { dayId: r.dayId, dayLabel: r.dayLabel, sessions: new Map() });
        }
        const day = dayMap.get(r.dayId);

        if (!day.sessions.has(r.sessionId)) {
            day.sessions.set(r.sessionId, {
                sessionId: r.sessionId,
                sessionLabel: r.sessionLabel,
                startMins: toMins(r.sessionStart),
                endMins: toMins(r.sessionEnd),
                shifts: [],
            });
        }
        const sess = day.sessions.get(r.sessionId);

        if (r.shiftId != null) {
            sess.shifts.push({
                shiftId: r.shiftId,
                shiftLabel: r.shiftLabel || '',
                deptKey: r.deptKey || null,
                startMins: toMins(r.shiftStart),
                endMins: toMins(r.shiftEnd),
            });
        }
    }

    return Array.from(dayMap.values()).map((day) => ({
        dayId: day.dayId,
        dayLabel: day.dayLabel,
        sessions: Array.from(day.sessions.values()).map((sess) => ({
            ...sess,
            firstShiftStartMins: sess.shifts.length > 0
                ? Math.min(...sess.shifts.map((sh) => sh.startMins ?? Infinity))
                : null,
        })),
    }));
}

/**
 * Delete a blackout window only if it belongs to the specified volunteer.
 * Used by the self-service My Account route so volunteers can only remove
 * their own blackouts.
 *
 * @param {number} id          - Blackout row id.
 * @param {number} volunteerId - Logged-in volunteer's id.
 * @returns {Promise<boolean>} True if a row was deleted.
 */
export async function deleteBlackoutForVolunteer(id, volunteerId) {
    const result = await exec(`
        DELETE FROM dbo.volunteer_blackouts
        WHERE id = @id AND volunteer_id = @volunteerId;
    `, (req) => {
        req.input('id', sql.Int, id);
        req.input('volunteerId', sql.Int, volunteerId);
    });
    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Fetch all blackout rows for a given volunteer across every convention day.
 * Unlike getBlackoutsForVolunteer(), this returns all days at once so the
 * BlackoutTimeline component can populate every track in a single request.
 *
 * @param {number} volunteerId
 * @returns {Promise<Array<{
 *   id:             number,
 *   conventionDayId: number,
 *   startMins:      number,
 *   endMins:        number,
 *   reason:         string|null
 * }>>}
 */
export async function getVolunteerBlackouts(volunteerId) {
    const result = await exec(`
        SELECT
            id,
            convention_day_id AS conventionDayId,
            start_mins        AS startMins,
            end_mins          AS endMins,
            reason
        FROM  dbo.volunteer_blackouts
        WHERE volunteer_id = @volunteerId
        ORDER BY convention_day_id, start_mins;
    `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
    });
    return result.recordset || [];
}

/**
 * Replace all blackout rows for a volunteer with the supplied array.
 * Executes a DELETE then a batch of INSERTs sequentially.
 * If the blackouts array is empty the DELETE still runs, clearing all rows.
 *
 * @param {number} volunteerId
 * @param {Array<{
 *   conventionDayId: number,
 *   startMins:       number,
 *   endMins:         number,
 *   reason?:         string|null
 * }>} blackouts
 * @param {string} createdBy  Username / email of the acting user.
 * @returns {Promise<void>}
 */
export async function saveVolunteerBlackouts(volunteerId, blackouts, createdBy) {
    await exec(`
        DELETE FROM dbo.volunteer_blackouts
        WHERE volunteer_id = @volunteerId;
    `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
    });

    for (const b of blackouts) {
        await exec(`
            INSERT INTO dbo.volunteer_blackouts
                (volunteer_id, convention_day_id, start_mins, end_mins, reason, created_by, created_at)
            VALUES
                (@volunteerId, @conventionDayId, @startMins, @endMins, @reason, @createdBy, SYSUTCDATETIME());
        `, (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
            req.input('conventionDayId', sql.Int, b.conventionDayId);
            req.input('startMins', sql.Int, b.startMins);
            req.input('endMins', sql.Int, b.endMins);
            req.input('reason', sql.NVarChar(200), b.reason || null);
            req.input('createdBy', sql.NVarChar(200), createdBy || null);
        });
    }
}
/**
 * Fetch all data needed to render the Master Conflict Grid for a given year.
 *
 * Returns four arrays:
 *  - shifts:      ordered columns (day + shift info with times as minutes)
 *  - volunteers:  rows (only those with at least one assignment)
 *  - assignments: volunteer_id → shift_id pairs
 *  - blackouts:   volunteer_id → day_id time ranges
 *
 * @param {number} year
 * @returns {Promise<{
 *   shifts:      Array<{shift_id:number, shift_label:string, start_mins:number, end_mins:number, department:string, day_id:number, day_label:string, convention_date:string}>,
 *   volunteers:  Array<{id:number, firstName:string, lastName:string}>,
 *   assignments: Array<{volunteer_id:number, shift_id:number}>,
 *   blackouts:   Array<{volunteer_id:number, day_id:number, start_mins:number, end_mins:number}>
 * }>}
 */
export async function getConflictGridData(year) {
    const result = await exec(`
        -- 1) Shifts (columns)
        SELECT
            sh.id                                                    AS shift_id,
            sh.label                                                 AS shift_label,
            DATEDIFF(MINUTE, CAST('00:00' AS TIME), sh.start_time)   AS start_mins,
            DATEDIFF(MINUTE, CAST('00:00' AS TIME), sh.end_time)     AS end_mins,
            sc.dept_key AS department,
            sc.name     AS department_name,
            (SELECT STRING_AGG(dsc.dept_key, ',')
             FROM dbo.shift_double_booking db
             JOIN dbo.scheduler_categories dsc ON dsc.id = db.category_id
             WHERE db.shift_id = sh.id)                              AS double_booking_keys,
            cd.id                                                    AS day_id,
            cd.label                                                 AS day_label,
            cd.convention_date
        FROM dbo.shifts sh
        LEFT JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
        JOIN dbo.sessions se ON se.id = sh.session_id
        JOIN dbo.convention_days cd ON cd.id = se.convention_day_id
        WHERE cd.year = @year
          AND sh.category_id IS NOT NULL
        ORDER BY cd.convention_date, sh.start_time, sh.end_time;

        -- 2) All active volunteers for this convention year (current department)
        SELECT v.id, v.firstName, v.lastName
        FROM dbo.volunteer_in v
        JOIN dbo.department_members m
          ON m.volunteer_id = v.id AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
        WHERE m.active_current_year = 1
          AND v.registration_status <> 'deleted'
        ORDER BY v.lastName, v.firstName;

        -- 3) Assignments (volunteer → shift)
        SELECT DISTINCT ssa.volunteer_id, sa.shift_id
        FROM dbo.shift_slot_assignments ssa
        JOIN dbo.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
        JOIN dbo.shifts sh               ON sh.id = sa.shift_id
        JOIN dbo.sessions se             ON se.id = sh.session_id
        JOIN dbo.convention_days cd       ON cd.id = se.convention_day_id
        WHERE cd.year = @year;

        -- 4) Blackouts
        SELECT vb.volunteer_id,
               vb.convention_day_id AS day_id,
               vb.start_mins,
               vb.end_mins
        FROM dbo.volunteer_blackouts vb
        JOIN dbo.convention_days cd ON cd.id = vb.convention_day_id
        WHERE cd.year = @year;
    `, (req) => {
        req.input('year', sql.Int, year);
    });

    return {
        // Crew keys each shift may overlap with (3.1.0); an overlap is
        // allowed when either shift lists the other's department.
        shifts: (result.recordsets[0] || []).map((sh) => ({
            ...sh,
            double_booking: String(sh.double_booking_keys || '')
                .split(',').map((k) => k.trim()).filter(Boolean),
        })),
        volunteers: result.recordsets[1] || [],
        assignments: result.recordsets[2] || [],
        blackouts: result.recordsets[3] || [],
    };
}
/**
 * What Schedule Analysis needs for back-to-back shifts and long stretches
 * (3.12.0) for the current department and year: every placement with its
 * location, each crew's long-stretch limit, and the department's
 * back-to-back gap. Shift times and crews come from getConflictGridData()'s
 * shifts.
 *
 * @param {number} year
 * @returns {Promise<{
 *   placements: Array<{ volunteer_id: number, shift_id: number,
 *                       schedule_assignment_id: number, location_task_id: number|null }>,
 *   crewLimits: Map<string, number>,
 *   gapMinutes: number
 * }>}
 *   crewLimits: crew key → hours (0 = no limit).
 */
export async function getPlacementsForChains(year) {
    const result = await exec(`
        SELECT DISTINCT ssa.volunteer_id, sa.shift_id,
               sa.id AS schedule_assignment_id, sa.location_task_id
        FROM dbo.shift_slot_assignments ssa
        JOIN dbo.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
        JOIN dbo.shifts sh               ON sh.id = sa.shift_id
        JOIN dbo.sessions se             ON se.id = sh.session_id
        JOIN dbo.convention_days cd      ON cd.id = se.convention_day_id
        WHERE cd.year = @year;

        SELECT dept_key, long_stretch_hours
        FROM dbo.scheduler_categories;

        SELECT back_to_back_gap_minutes
        FROM dbo.departments
        WHERE id = CAST(SESSION_CONTEXT(N'department_id') AS INT);
    `, (req) => {
        req.input('year', sql.Int, year);
    });
    /** @type {Map<string, number>} */
    const crewLimits = new Map();
    for (const c of result.recordsets?.[1] || []) {
        crewLimits.set(c.dept_key, isValidLongStretchHours(c.long_stretch_hours)
            ? c.long_stretch_hours
            : LONG_STRETCH_DEFAULT_HOURS);
    }
    const gap = result.recordsets?.[2]?.[0]?.back_to_back_gap_minutes;
    return {
        placements: result.recordsets?.[0] || [],
        crewLimits,
        gapMinutes: isValidGapMinutes(gap) ? gap : BACK_TO_BACK_DEFAULT_GAP_MINUTES,
    };
}
/**
 * Removes a volunteer from all slot assignments on a given shift.
 * Used by the conflict grid context menu and violations panel actions.
 *
 * @param {number} volunteerId
 * @param {number} shiftId
 * @returns {Promise<boolean>} True if at least one row was deleted.
 */
export async function removeVolunteerFromShift(volunteerId, shiftId) {
    const result = await exec(
        `DELETE ssa
         FROM   dbo.shift_slot_assignments ssa
         JOIN   dbo.schedule_assignments   sa ON sa.id = ssa.schedule_assignment_id
         WHERE  ssa.volunteer_id = @volunteerId
           AND  sa.shift_id      = @shiftId`,
        (req) => {
            req.input("volunteerId", sql.Int, volunteerId);
            req.input("shiftId", sql.Int, shiftId);
        },
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}
/**
 * Format a mssql TIME column value (UTC-epoch Date) as "h:mm AM/PM".
 * TIME columns come back as Date objects anchored to UTC midnight,
 * so we use UTC hours/minutes to avoid local timezone offset shifts.
 *
 * @param {Date|null} dateObj
 * @returns {string|null}
 */
function formatSchedulerTime(dateObj) {
    if (!dateObj) return null;
    const h = dateObj.getUTCHours();
    const m = dateObj.getUTCMinutes();
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}



/**
 * @typedef {object} SchedulerRoleSeats
 * One role's seats on a shift location (3.4.0). The grid draws `max` seats;
 * the first `min` are required, up to `target` ideal, the rest extra.
 * @property {number} id
 * @property {string} name
 * @property {string} shortLabel
 * @property {'lead'|'assistant'|'member'} tier
 * @property {string|null} color      NULL = the crew's colour.
 * @property {string|null} duties     The crew's override, else the role's text.
 * @property {number} min
 * @property {number} target
 * @property {number} max
 * @property {RoleRequirement|null} requirement
 */

/**
 * Fetch all shifts for a convention day and shape them into the scheduler
 * JSON payload consumed by the frontend drag-and-drop grid.
 *
 * Output shape:
 * ```
 * {
 *   day: {
 *     "<day_label>": {
 *       id: number,
 *       department: {
 *         "<dept_key>": {
 *           dpt_name: string,
 *           shift: {
 *             "<shift_id>": {
 *               id:         number,
 *               shift_name: string,
 *               schedule:   { start_time: string, end_time: string },
 *               location: {
 *                 "loc_N": {
 *                   id: number, name: string,
 *                   locationId: number|null   (3.12.0; locations_tasks.id),
 *                   roles: SchedulerRoleSeats[]   (3.4.0; lead → assistant → members)
 *                 }
 *               }
 *             }
 *           }
 *         }
 *       }
 *     }
 *   }
 * }
 * ```
 *
 * Only shifts that have a non-null `department` column are included.
 * Shifts with no schedule_assignments produce an empty `location` object.
 *
 * @param {number} dayId
 * @returns {Promise<object>}
 */
export async function getSchedulerData(dayId) {
    const result = await exec(`
        SELECT
            cd.id               AS day_id,
            cd.label            AS day_label,
            sh.id               AS shift_id,
            sh.label            AS shift_name,
            sh.start_time       AS shift_start,
            sh.end_time         AS shift_end,
            sc.dept_key         AS shift_department,
            sc.name             AS shift_dept_name,
            sh.is_meeting,
            sh.sms_code,
            (SELECT STRING_AGG(dsc.dept_key, ',')
             FROM dbo.shift_double_booking db
             JOIN dbo.scheduler_categories dsc ON dsc.id = db.category_id
             WHERE db.shift_id = sh.id) AS double_booking_keys,
            sa.id               AS assignment_id,
            sa.location_task_id,
            lt.name             AS location_name
        FROM dbo.convention_days cd
        INNER JOIN dbo.sessions se
            ON se.convention_day_id = cd.id
        INNER JOIN dbo.shifts sh
            ON sh.session_id = se.id
        LEFT JOIN dbo.scheduler_categories sc
            ON sc.id = sh.category_id
        LEFT JOIN dbo.schedule_assignments sa
            ON sa.shift_id = sh.id
        LEFT JOIN dbo.locations_tasks lt
            ON lt.id = sa.location_task_id
        WHERE cd.id = @dayId
          AND (sh.category_id IS NOT NULL OR sh.is_meeting = 1)
        ORDER BY sh.start_time, sc.sort_order, sa.id;

        -- Seats by role (3.4.0), one row per location and role.
        SELECT
            rs.schedule_assignment_id,
            r.id                    AS role_id,
            r.name,
            r.short_label,
            r.tier,
            r.color,
            COALESCE(NULLIF(o.duties, N''), r.duties) AS duties,
            r.required_permission,
            r.required_position_id,
            p.name                  AS required_position_name,
            rs.min_count,
            rs.target_count,
            rs.max_count
        FROM dbo.shift_role_slots rs
        JOIN dbo.crew_roles r            ON r.id  = rs.role_id
        JOIN dbo.schedule_assignments sa ON sa.id = rs.schedule_assignment_id
        JOIN dbo.shifts sh               ON sh.id = sa.shift_id
        JOIN dbo.sessions se             ON se.id = sh.session_id
        LEFT JOIN dbo.crew_role_overrides o
            ON o.role_id = r.id AND o.category_id = sh.category_id
        LEFT JOIN dbo.positions p        ON p.id = r.required_position_id
        WHERE se.convention_day_id = @dayId
        ORDER BY rs.schedule_assignment_id, ${roleTierRankSql('r')},
                 CASE WHEN r.category_id IS NULL THEN 1 ELSE 0 END, r.sort_order, r.id;
    `, (req) => {
        req.input('dayId', sql.Int, dayId);
    });

    const rows = result.recordsets?.[0] || [];
    const payload = { day: {} };
    if (rows.length === 0) return payload;

    /** @type {Map<number, SchedulerRoleSeats[]>} location (schedule_assignments id) → its roles */
    const rolesByLocation = new Map();
    for (const r of result.recordsets?.[1] || []) {
        if (!rolesByLocation.has(r.schedule_assignment_id)) rolesByLocation.set(r.schedule_assignment_id, []);
        rolesByLocation.get(r.schedule_assignment_id).push({
            id: r.role_id,
            name: r.name || '',
            shortLabel: r.short_label || '',
            tier: r.tier,
            color: r.color || null,
            duties: r.duties || null,
            min: Number(r.min_count) || 0,
            target: Number(r.target_count) || 0,
            max: Number(r.max_count) || 0,
            requirement: r.required_permission
                ? { kind: 'permission', permissionKey: r.required_permission, positionId: null, positionName: null }
                : r.required_position_id
                    ? {
                        kind: 'position', permissionKey: null,
                        positionId: r.required_position_id, positionName: r.required_position_name || '',
                    }
                    : null,
        });
    }

    const firstRow = rows[0];
    const dayLabel = firstRow.day_label;

    /** @type {{ id: number, department: Record<string, object>, meetings: Array }} */
    const dayObj = { id: firstRow.day_id, department: {}, meetings: [] };
    payload.day[dayLabel] = dayObj;

    /** @type {Set<number>} track meeting shift ids already added */
    const seenMeetings = new Set();

    for (const row of rows) {
        // Meeting shifts go into a flat array, not a dept column
        if (row.is_meeting) {
            if (!seenMeetings.has(row.shift_id)) {
                seenMeetings.add(row.shift_id);
                dayObj.meetings.push({
                    id: row.shift_id,
                    shift_name: row.shift_name || '',
                    sms_code: row.sms_code || null,
                    schedule: {
                        start_time: formatSchedulerTime(row.shift_start),
                        end_time: formatSchedulerTime(row.shift_end),
                    },
                });
            }
            continue;
        }

        const dept = row.shift_department;
        if (!dept) continue;

        if (!dayObj.department[dept]) {
            dayObj.department[dept] = {
                dpt_name: row.shift_dept_name || dept,
                shift: {},
            };
        }

        const deptObj = dayObj.department[dept];
        const shiftKey = String(row.shift_id);

        if (!deptObj.shift[shiftKey]) {
            deptObj.shift[shiftKey] = {
                id: row.shift_id,
                shift_name: row.shift_name || '',
                schedule: {
                    start_time: formatSchedulerTime(row.shift_start),
                    end_time: formatSchedulerTime(row.shift_end),
                },
                // Crew keys this shift may overlap with (3.1.0).
                double_booking: String(row.double_booking_keys || '')
                    .split(',').map((k) => k.trim()).filter(Boolean),
                location: {},
            };
        }

        if (row.assignment_id != null) {
            const locs = deptObj.shift[shiftKey].location;
            const locKey = `loc_${Object.keys(locs).length + 1}`;
            locs[locKey] = {
                id: row.assignment_id,
                name: row.location_name || '',
                // Same location on two shifts = "stays on" (3.12.0).
                locationId: row.location_task_id ?? null,
                roles: rolesByLocation.get(row.assignment_id) || [],
            };
        }
    }

    return payload;
}

/**
 * Fetch all active registered volunteers with crew eligibility flags
 * for the scheduler's name pool and drop guards.
 *
 * Includes only volunteers who are fully registered and active for
 * the current convention year. Deleted volunteers are excluded by
 * the `registration_status = 'registered'` filter.
 *
 * @returns {Promise<Array<{
 *   id:        number,
 *   firstName: string,
 *   lastName:  string,
 *   positions: string,   position names, "A, B" (3d-8c; was role)
 *   tier:      number,   highest position tier (0 = none)
 *   canLead:   boolean,  holds shifts.lead: may fill a Keyman slot
 *   topPosition: string, name of the highest-tier position ('' = none)
 *   gender:    string|null,
 *   crews:     number[],  crews (scheduler_categories ids) in this department (3.3.0)
 *   positionIds:     number[],  active positions held here (3.4.0 role requirements)
 *   rolePermissions: string[],  the permissions crew roles require that they hold (3.4.0)
 *   hasAccount: boolean,  has a password (3.14.0: a department may require one to schedule)
 *   standards: { dobirth: string|null, gender: string|null, stamina: number|null,
 *                assignments: string[] }  what role standards check (3.16.0)
 * }>>}
 */
export async function getSchedulerVolunteers() {
    const result = await exec(`
        SELECT
            volunteer_in.id,
            volunteer_in.firstName,
            volunteer_in.lastName,
            volunteer_in.suffix,
            ps.position_names, ps.top_tier, ps.can_lead, ps.top_position,
            ps.role_tier, ps.role_position,
            volunteer_in.phone,
            volunteer_in.email,
            volunteer_in.gender,
            CAST(CASE WHEN volunteer_in.passwordHash IS NULL THEN 0 ELSE 1 END AS BIT) AS has_account,
            ${standardsProfileSql('volunteer_in')},
            ${crewIdsSql('volunteer_in.id')},
            (SELECT STRING_AGG(CAST(mpi.position_id AS NVARCHAR(12)), ',')
             FROM dbo.member_positions mpi
             JOIN dbo.positions ppi ON ppi.id = mpi.position_id AND ppi.active = 1
             WHERE mpi.volunteer_id = volunteer_in.id AND mpi.department_id = m.department_id) AS position_ids,
            (SELECT STRING_AGG(k.required_permission, ',')
             FROM (SELECT DISTINCT cr.required_permission
                   FROM dbo.crew_roles cr
                   WHERE cr.active = 1 AND cr.required_permission IS NOT NULL) k
             WHERE ${holdsPermissionSql('volunteer_in.id', 'k.required_permission')}) AS role_permissions,
            CASE
                WHEN n.note IS NOT NULL
                 AND LTRIM(RTRIM(n.note)) != ''
                 AND n.note_dismissed = 0
                THEN 1 ELSE 0
            END AS has_note,
            ISNULL((
                SELECT COUNT(*)
                FROM   dbo.ai_blackout_suggestions abs
                WHERE  abs.volunteer_id = volunteer_in.id
                  AND  abs.applied      = 0
            ), 0) AS pending_constraints
        FROM dbo.volunteer_in
        JOIN dbo.department_members m
          ON m.volunteer_id = volunteer_in.id AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
        LEFT JOIN dbo.volunteer_notes n
          ON n.volunteer_id = volunteer_in.id AND n.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
        ${positionSummarySql("m")}
        WHERE m.active_current_year = 1
          AND volunteer_in.registration_status <> 'deleted'
        ORDER BY volunteer_in.lastName, volunteer_in.firstName;
    `);

    return (result.recordset || []).map((r) => ({
        id: r.id,
        firstName: r.firstName || '',
        lastName: r.lastName || '',
        suffix: r.suffix || null,
        ...positionSummaryFields(r),
        phone: r.phone || null,
        email: r.email || null,
        gender: r.gender || null,
        hasAccount: !!r.has_account,
        standards: (({ dobirth, ...rest }) => ({ ...rest, dobirth: dobirth ? new Date(dobirth).toISOString().slice(0, 10) : null }))(standardsProfileOf(r)),
        has_note: !!r.has_note,
        pending_constraints: r.pending_constraints || 0,
        crews: parseIdList(r.crew_ids),
        positionIds: parseIdList(r.position_ids),
        rolePermissions: String(r.role_permissions || '').split(',').filter(Boolean),
    }));
}

/**
 * The Scheduler's name pool for a CLOSED convention year (3.18.0, read-only
 * past-year view): everyone active in this department that year
 * (volunteer_year_status.was_active = 1), with that year's crews
 * (volunteer_year_crews) and the positions they held that year
 * (member_position_history, taken at the rollover). Same shape as
 * getSchedulerVolunteers(); `canLead` and `rolePermissions` are empty —
 * nothing can be placed in a closed year. Deleted accounts are left out.
 *
 * @param {number} year A closed convention year.
 * @returns {Promise<Array<object>>} Rows shaped like getSchedulerVolunteers()'s.
 */
export async function getSchedulerVolunteersForYear(year) {
    const result = await exec(`
        DECLARE @dept INT = CAST(SESSION_CONTEXT(N'department_id') AS INT);
        SELECT
            v.id,
            v.firstName,
            v.lastName,
            v.suffix,
            v.phone,
            v.email,
            v.gender,
            CAST(CASE WHEN v.passwordHash IS NULL THEN 0 ELSE 1 END AS BIT) AS has_account,
            ${standardsProfileSql('v')},
            (SELECT STRING_AGG(CAST(yc.category_id AS NVARCHAR(12)), N',')
             FROM dbo.volunteer_year_crews yc
             WHERE yc.volunteer_id = v.id AND yc.year = @year AND yc.department_id = @dept) AS crew_ids,
            hp.position_names, hp.top_tier, hp.top_position, hp.role_tier, hp.role_position, hp.position_ids,
            CAST(0 AS INT) AS can_lead
        FROM dbo.volunteer_year_status ys
        JOIN dbo.volunteer_in v ON v.id = ys.volunteer_id
        OUTER APPLY (
            SELECT
                STUFF((SELECT N', ' + h.position_name
                       FROM dbo.member_position_history h
                       LEFT JOIN dbo.positions p ON p.id = h.position_id
                       WHERE h.year = @year AND h.volunteer_id = v.id AND h.department_id = @dept
                       ORDER BY ISNULL(p.sort_order, 0), h.position_name
                       FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 2, N'') AS position_names,
                (SELECT MAX(CASE WHEN p.is_department_admin = 1 THEN 4 ELSE ISNULL(h.tier, 1) END)
                 FROM dbo.member_position_history h
                 LEFT JOIN dbo.positions p ON p.id = h.position_id
                 WHERE h.year = @year AND h.volunteer_id = v.id AND h.department_id = @dept) AS top_tier,
                (SELECT TOP 1 h.position_name
                 FROM dbo.member_position_history h
                 LEFT JOIN dbo.positions p ON p.id = h.position_id
                 WHERE h.year = @year AND h.volunteer_id = v.id AND h.department_id = @dept
                 ORDER BY CASE WHEN p.is_department_admin = 1 THEN 4 ELSE ISNULL(h.tier, 1) END DESC,
                          ISNULL(p.sort_order, 0), h.position_name) AS top_position,
                (SELECT MAX(ISNULL(h.tier, 1))
                 FROM dbo.member_position_history h
                 LEFT JOIN dbo.positions p ON p.id = h.position_id
                 WHERE h.year = @year AND h.volunteer_id = v.id AND h.department_id = @dept
                   AND ISNULL(p.is_department_admin, 0) = 0 AND ISNULL(h.tier, 1) < 4) AS role_tier,
                (SELECT TOP 1 h.position_name
                 FROM dbo.member_position_history h
                 LEFT JOIN dbo.positions p ON p.id = h.position_id
                 WHERE h.year = @year AND h.volunteer_id = v.id AND h.department_id = @dept
                   AND ISNULL(p.is_department_admin, 0) = 0 AND ISNULL(h.tier, 1) < 4
                 ORDER BY ISNULL(h.tier, 1) DESC, ISNULL(p.sort_order, 0), h.position_name) AS role_position,
                (SELECT STRING_AGG(CAST(h.position_id AS NVARCHAR(12)), N',')
                 FROM dbo.member_position_history h
                 WHERE h.year = @year AND h.volunteer_id = v.id AND h.department_id = @dept) AS position_ids
        ) hp
        WHERE ys.year = @year
          AND ys.department_id = @dept
          AND ys.was_active = 1
          AND v.registration_status <> 'deleted'
        ORDER BY v.lastName, v.firstName;
    `, (req) => { req.input('year', sql.Int, year); });

    return (result.recordset || []).map((r) => ({
        id: r.id,
        firstName: r.firstName || '',
        lastName: r.lastName || '',
        suffix: r.suffix || null,
        ...positionSummaryFields(r),
        phone: r.phone || null,
        email: r.email || null,
        gender: r.gender || null,
        hasAccount: !!r.has_account,
        standards: (({ dobirth, ...rest }) => ({ ...rest, dobirth: dobirth ? new Date(dobirth).toISOString().slice(0, 10) : null }))(standardsProfileOf(r)),
        has_note: false,
        pending_constraints: 0,
        crews: parseIdList(r.crew_ids),
        positionIds: parseIdList(r.position_ids),
        rolePermissions: [],
    }));
}

// ============================================================
// CREW MATRIX
// ============================================================

/**
 * Fetch all volunteers active for the current convention year with the
 * crews they're on (3.3.0: volunteer_crews, not the crew_* columns). Used
 * to populate the crew assignment matrix, which draws one column per
 * active crew (getActiveCrews()).
 *
 * Includes all volunteers regardless of registration status or accountType —
 * the only filter is active_current_year = 1.
 *
 * @returns {Promise<Array<{
 *   id:                  number,
 *   firstName:           string,
 *   lastName:            string,
 *   positions:           string,   position names (3d-8c; was role)
 *   tier:                number,   highest position tier (0 = none)
 *   canLead:             boolean,
 *   gender:              string|null,
 *   crews:               number[],  crews (scheduler_categories ids) they're on
 * }>>}
 */
export async function getCrewMatrix() {
    const result = await exec(`
        SELECT
            v.id,
            v.firstName,
            v.lastName,
            ps.position_names, ps.top_tier, ps.can_lead,
            v.gender,
            ${crewIdsSql('v.id')}
        FROM dbo.volunteer_in v
        JOIN dbo.department_members m
          ON m.volunteer_id = v.id AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
        ${positionSummarySql("m")}
        WHERE m.active_current_year = 1
          AND v.registration_status <> 'deleted'
        ORDER BY v.lastName, v.firstName;
    `);

    return (result.recordset || []).map((r) => ({
        id: r.id,
        firstName: r.firstName || '',
        lastName: r.lastName || '',
        ...positionSummaryFields(r),
        gender: r.gender || null,
        crews: parseIdList(r.crew_ids),
    }));
}

/**
 * Get a volunteer's saved scheduler column preferences (department column
 * order, hidden departments, and meeting-column hidden state).
 *
 * @param {number} volunteerId
 * @returns {Promise<{order:string[], hidden:string[], meetingHidden:boolean}|null>}
 */
export async function getSchedulerColumnPrefs(volunteerId) {
    const result = await exec(`
        SELECT scheduler_column_prefs
        FROM dbo.volunteer_in
        WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, volunteerId);
    });
    const raw = result.recordset[0]?.scheduler_column_prefs;
    if (!raw) return null;
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

/**
 * Save a volunteer's scheduler column preferences.
 *
 * @param {number} volunteerId
 * @param {{order:string[], hidden:string[], meetingHidden:boolean}} prefs
 * @returns {Promise<boolean>} True if a row was updated.
 */
export async function updateSchedulerColumnPrefs(volunteerId, prefs) {
    const result = await exec(`
        UPDATE dbo.volunteer_in
        SET scheduler_column_prefs = @prefs
        WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, volunteerId);
        req.input('prefs', sql.NVarChar(1000), JSON.stringify(prefs));
    });
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * SQL condition: the volunteer is an active-this-year, non-deleted member
 * of the current department — someone the Crew Matrix may change.
 *
 * @param {string} volunteerIdExpr SQL expression for the volunteer id.
 * @returns {string}
 */
function crewEditableMemberSql(volunteerIdExpr) {
    return `EXISTS (SELECT 1 FROM dbo.department_members m
                    JOIN dbo.volunteer_in v ON v.id = m.volunteer_id
                    WHERE m.volunteer_id = ${volunteerIdExpr}
                      AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
                      AND m.active_current_year = 1
                      AND v.registration_status <> 'deleted')`;
}

/**
 * Put a volunteer on, or take them off, one crew (3.3.0; replaces
 * updateVolunteerCrew() and its crew-key column map). The crew must be one
 * of the current department's crews; adding needs it active. Used by the
 * Crew Matrix toggles.
 *
 * @param {number}  volunteerId
 * @param {number}  categoryId  The crew (scheduler_categories id).
 * @param {boolean} on          True to add, false to remove.
 * @param {number|null} userId  Who made the change (volunteer_crews.added_by).
 * @returns {Promise<boolean>} False when the volunteer isn't an active
 *          member or the crew isn't the department's (active, when adding).
 */
export async function setVolunteerCrew(volunteerId, categoryId, on, userId) {
    const result = await exec(
        `DECLARE @ok BIT = 0;
         IF ${crewEditableMemberSql('@vid')}
            AND EXISTS (SELECT 1 FROM dbo.scheduler_categories sc
                        WHERE sc.id = @cid
                          AND sc.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
                          AND (@on = 0 OR sc.active = 1))
             SET @ok = 1;

         IF @ok = 1 AND @on = 1
             INSERT INTO dbo.volunteer_crews (volunteer_id, category_id, department_id, added_by)
             SELECT @vid, sc.id, sc.department_id, @uid
             FROM dbo.scheduler_categories sc
             WHERE sc.id = @cid
               AND NOT EXISTS (SELECT 1 FROM dbo.volunteer_crews vc
                               WHERE vc.volunteer_id = @vid AND vc.category_id = @cid);
         ELSE IF @ok = 1
             DELETE FROM dbo.volunteer_crews WHERE volunteer_id = @vid AND category_id = @cid;

         SELECT @ok AS ok;`,
        (req) => {
            req.input('vid', sql.Int, volunteerId);
            req.input('cid', sql.Int, categoryId);
            req.input('on', sql.Bit, on ? 1 : 0);
            req.input('uid', sql.Int, Number.isInteger(userId) ? userId : null);
        },
    );
    return !!result.recordset?.[0]?.ok;
}

/**
 * Put several volunteers on, or take them off, one crew in one statement
 * (3.3.0; the Crew Matrix's toggle-all). Volunteers who aren't active
 * members of the department are skipped.
 *
 * @param {number[]} volunteerIds
 * @param {number}   categoryId  The crew (scheduler_categories id).
 * @param {boolean}  on          True to add, false to remove.
 * @param {number|null} userId   Who made the change.
 * @returns {Promise<number|null>} How many of the volunteers the change
 *          applied to, or null when the crew isn't the department's
 *          (active, when adding).
 */
export async function batchSetVolunteerCrew(volunteerIds, categoryId, on, userId) {
    const ids = [...new Set((volunteerIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (ids.length === 0) return 0;

    const result = await exec(
        `SET XACT_ABORT ON;
         DECLARE @people TABLE (id INT PRIMARY KEY);
         DECLARE @crewOk BIT = 0;

         IF EXISTS (SELECT 1 FROM dbo.scheduler_categories sc
                    WHERE sc.id = @cid
                      AND sc.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
                      AND (@on = 0 OR sc.active = 1))
             SET @crewOk = 1;

         IF @crewOk = 1
         BEGIN
             INSERT INTO @people (id)
             SELECT DISTINCT j.id
             FROM OPENJSON(@ids) WITH (id INT '$') j
             WHERE ${crewEditableMemberSql('j.id')};

             BEGIN TRANSACTION;
             IF @on = 1
                 INSERT INTO dbo.volunteer_crews (volunteer_id, category_id, department_id, added_by)
                 SELECT p.id, sc.id, sc.department_id, @uid
                 FROM @people p
                 CROSS JOIN dbo.scheduler_categories sc
                 WHERE sc.id = @cid
                   AND NOT EXISTS (SELECT 1 FROM dbo.volunteer_crews vc
                                   WHERE vc.volunteer_id = p.id AND vc.category_id = @cid);
             ELSE
                 DELETE vc
                 FROM dbo.volunteer_crews vc
                 JOIN @people p ON p.id = vc.volunteer_id
                 WHERE vc.category_id = @cid;
             COMMIT TRANSACTION;
         END

         SELECT @crewOk AS crew_ok, (SELECT COUNT(*) FROM @people) AS applied;`,
        (req) => {
            req.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids));
            req.input('cid', sql.Int, categoryId);
            req.input('on', sql.Bit, on ? 1 : 0);
            req.input('uid', sql.Int, Number.isInteger(userId) ? userId : null);
        },
    );
    const row = result.recordset?.[0] ?? {};
    return row.crew_ok ? Number(row.applied) || 0 : null;
}

// ============================================================
// Crew roles (3.4.0)
// ============================================================

/**
 * @typedef {object} CrewRole
 * @property {number} id
 * @property {number|null} categoryId    The crew; null = department-wide.
 * @property {string} name
 * @property {string} shortLabel
 * @property {'lead'|'assistant'|'member'} tier
 * @property {string|null} duties
 * @property {string|null} requiredPermission
 * @property {number|null} requiredPositionId
 * @property {string|null} requiredPositionName
 * @property {number} defaultCount
 * @property {string|null} color
 * @property {number} sortOrder
 * @property {boolean} active
 * @property {number} inUse   Locations of the active year (or later) using it.
 * @property {boolean} useDepartmentStandards  3.16.0: the role uses the department's standards.
 * @property {any[]} ways      3.16.0: the role's own standards (ways in).
 * @property {number[]} notNeededFor  3.16.2, department-wide roles: crews that marked it not needed.
 * @property {Record<string, number>} crewUse  3.16.2, department-wide roles: crew id →
 *   locations of the active year (or later) with its seats.
 * @property {boolean} deleted   3.18.0: hidden (deleted_at set) — only returned for a past `year`.
 * @property {number} seatsInYear  3.18.0: seats in `year`'s locations (0 without `year`).
 */

/**
 * Every crew role of the current department (3.4.0), active and retired,
 * with the crews' duties overrides for department-wide roles (3.16.2: and
 * which crews marked one not needed). In order: crew-less roles first, then
 * by crew, tier, sort order, name.
 *
 * 3.18.0: with `year` (a past year, Timelines ?year=), hidden roles that
 * have seats in that year come back too (`deleted: true`), and every role
 * carries `seatsInYear`, so a closed year's seats show their role by name.
 *
 * @param {{ year?: number|null }} [opts]
 * @returns {Promise<{ roles: CrewRole[],
 *   overrides: Array<{ roleId: number, categoryId: number, duties: string, notNeeded: boolean }> }>}
 */
export async function getCrewRoles({ year = null } = {}) {
    const result = await exec(
        `DECLARE @year INT = (SELECT TOP 1 year FROM dbo.convention_years WHERE status = N'active' ORDER BY year DESC);
         SELECT r.id, r.category_id, r.name, r.short_label, r.tier, r.duties,
                r.required_permission, r.required_position_id, p.name AS position_name,
                r.default_count, r.color, r.sort_order, r.active, r.deleted_at,
                r.use_department_standards, r.standards_json,
                (SELECT COUNT(*)
                 FROM dbo.shift_role_slots rs
                 JOIN dbo.schedule_assignments sa ON sa.id = rs.schedule_assignment_id
                 JOIN dbo.shifts sh               ON sh.id = sa.shift_id
                 JOIN dbo.sessions se             ON se.id = sh.session_id
                 JOIN dbo.convention_days cd      ON cd.id = se.convention_day_id
                 WHERE rs.role_id = r.id AND cd.year = @viewYear) AS year_seats,
                (SELECT COUNT(*)
                 FROM dbo.shift_role_slots rs
                 JOIN dbo.schedule_assignments sa ON sa.id = rs.schedule_assignment_id
                 JOIN dbo.shifts sh               ON sh.id = sa.shift_id
                 JOIN dbo.sessions se             ON se.id = sh.session_id
                 JOIN dbo.convention_days cd      ON cd.id = se.convention_day_id
                 WHERE rs.role_id = r.id AND (@year IS NULL OR cd.year >= @year)) AS in_use
         FROM dbo.crew_roles r
         LEFT JOIN dbo.positions p ON p.id = r.required_position_id
         WHERE r.deleted_at IS NULL  -- 3.16.0: deleted roles stay only for past years
            -- 3.18.0: ...and show again when that past year is viewed
            OR (@viewYear IS NOT NULL AND EXISTS (
                SELECT 1
                FROM dbo.shift_role_slots rs
                JOIN dbo.schedule_assignments sa ON sa.id = rs.schedule_assignment_id
                JOIN dbo.shifts sh               ON sh.id = sa.shift_id
                JOIN dbo.sessions se             ON se.id = sh.session_id
                JOIN dbo.convention_days cd      ON cd.id = se.convention_day_id
                WHERE rs.role_id = r.id AND cd.year = @viewYear))
         ORDER BY CASE WHEN r.category_id IS NULL THEN 0 ELSE 1 END, r.category_id,
                  ${roleTierRankSql('r')}, r.sort_order, r.name;

         SELECT o.role_id, o.category_id, o.duties, o.not_needed
         FROM dbo.crew_role_overrides o;

         -- 3.16.2: where each department-wide role has seats, by crew.
         SELECT rs.role_id, sh.category_id, COUNT(DISTINCT sa.id) AS locations
         FROM dbo.shift_role_slots rs
         JOIN dbo.crew_roles r            ON r.id = rs.role_id AND r.category_id IS NULL
         JOIN dbo.schedule_assignments sa ON sa.id = rs.schedule_assignment_id
         JOIN dbo.shifts sh               ON sh.id = sa.shift_id
         JOIN dbo.sessions se             ON se.id = sh.session_id
         JOIN dbo.convention_days cd      ON cd.id = se.convention_day_id
         WHERE sh.category_id IS NOT NULL AND (@year IS NULL OR cd.year >= @year)
         GROUP BY rs.role_id, sh.category_id;`,
        (req) => { req.input('viewYear', sql.Int, Number.isInteger(year) ? year : null); },
    );
    const [roles = [], overrides = [], crewUse = []] = result.recordsets || [];
    const isOn = (v) => v === true || v === 1;
    return {
        roles: roles.map((r) => ({
            id: r.id,
            categoryId: r.category_id ?? null,
            name: r.name || '',
            shortLabel: r.short_label || '',
            tier: r.tier,
            duties: r.duties || null,
            requiredPermission: r.required_permission || null,
            requiredPositionId: r.required_position_id ?? null,
            requiredPositionName: r.position_name || null,
            defaultCount: Number(r.default_count) || 0,
            color: r.color || null,
            sortOrder: Number(r.sort_order) || 0,
            active: r.active === true || r.active === 1,
            inUse: Number(r.in_use) || 0,
            // 3.16.0 standards (the Roles tab, 3.16.1).
            useDepartmentStandards: r.use_department_standards !== false && r.use_department_standards !== 0,
            ways: _standardsList(r.standards_json),
            // 3.16.2: crews that don't use this department-wide role, and where it has seats.
            notNeededFor: overrides.filter((o) => o.role_id === r.id && isOn(o.not_needed)).map((o) => o.category_id),
            crewUse: Object.fromEntries(crewUse.filter((u) => u.role_id === r.id)
                .map((u) => [String(u.category_id), Number(u.locations) || 0])),
            // 3.18.0: past-year view.
            deleted: r.deleted_at != null,
            seatsInYear: Number(r.year_seats) || 0,
        })),
        overrides: overrides.map((o) => ({
            roleId: o.role_id,
            categoryId: o.category_id,
            duties: o.duties || '',
            notNeeded: isOn(o.not_needed),
        })),
    };
}

/**
 * What saveCrewRole() takes (3.4.0). The caller checks the permission
 * key against the catalogue.
 *
 * @typedef {object} CrewRoleInput
 * @property {number|null} categoryId
 * @property {string} name
 * @property {string} shortLabel
 * @property {'lead'|'assistant'|'member'} tier
 * @property {string|null} duties
 * @property {string|null} requiredPermission
 * @property {number|null} requiredPositionId
 * @property {number} defaultCount
 * @property {string|null} color
 * @property {number} sortOrder
 * @property {boolean} active
 */

/**
 * Create (no `id`) or update a crew role in the current department
 * (3.4.0). The crew and the required position must be the department's;
 * at most one requirement. A role still used on locations of the active
 * year or later can't be retired.
 *
 * @param {number|null} id
 * @param {CrewRoleInput} data
 * @returns {Promise<{ ok: true, id: number } | { ok: false, error: string }>}
 */
export async function saveCrewRole(id, data) {
    const result = await exec(
        `SET XACT_ABORT ON;
         DECLARE @dept INT = CAST(SESSION_CONTEXT(N'department_id') AS INT);
         DECLARE @error NVARCHAR(200) = NULL, @outId INT = @id;

         IF @categoryId IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM dbo.scheduler_categories WHERE id = @categoryId)
             SET @error = N'That crew no longer exists.';
         ELSE IF @positionId IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM dbo.positions WHERE id = @positionId AND active = 1)
             SET @error = N'That position no longer exists.';
         ELSE IF @id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.crew_roles WHERE id = @id)
             SET @error = N'That role no longer exists.';
         ELSE IF @id IS NOT NULL AND @active = 0 AND EXISTS (
             SELECT 1
             FROM dbo.shift_role_slots rs
             JOIN dbo.schedule_assignments sa ON sa.id = rs.schedule_assignment_id
             JOIN dbo.shifts sh               ON sh.id = sa.shift_id
             JOIN dbo.sessions se             ON se.id = sh.session_id
             JOIN dbo.convention_days cd      ON cd.id = se.convention_day_id
             WHERE rs.role_id = @id
               AND cd.year >= ISNULL((SELECT TOP 1 year FROM dbo.convention_years WHERE status = N'active' ORDER BY year DESC), 0))
             SET @error = N'This role is still used on shift locations this year. Take it off those locations in Timelines first.';
         ELSE IF @id IS NULL
         BEGIN
             DECLARE @ins TABLE (id INT);
             INSERT INTO dbo.crew_roles
                 (department_id, category_id, name, short_label, tier, duties, required_permission,
                  required_position_id, default_count, color, sort_order, active)
             OUTPUT INSERTED.id INTO @ins
             VALUES (@dept, @categoryId, @name, @shortLabel, @tier, @duties, @permission,
                     @positionId, @defaultCount, @color, @sortOrder, @active);
             SET @outId = (SELECT TOP 1 id FROM @ins);
         END
         ELSE
             UPDATE dbo.crew_roles
             SET    category_id = @categoryId, name = @name, short_label = @shortLabel, tier = @tier,
                    duties = @duties, required_permission = @permission, required_position_id = @positionId,
                    default_count = @defaultCount, color = @color, sort_order = @sortOrder, active = @active
             WHERE  id = @id;

         SELECT @error AS error, @outId AS id;`,
        (req) => {
            req.input('id', sql.Int, Number.isInteger(id) ? id : null);
            req.input('categoryId', sql.Int, Number.isInteger(data.categoryId) ? data.categoryId : null);
            req.input('name', sql.NVarChar(60), data.name);
            req.input('shortLabel', sql.NVarChar(12), data.shortLabel);
            req.input('tier', sql.VarChar(10), data.tier);
            req.input('duties', sql.NVarChar(300), data.duties || null);
            req.input('permission', sql.NVarChar(60), data.requiredPermission || null);
            req.input('positionId', sql.Int, data.requiredPermission ? null
                : (Number.isInteger(data.requiredPositionId) ? data.requiredPositionId : null));
            req.input('defaultCount', sql.Int, data.defaultCount);
            req.input('color', sql.VarChar(7), data.color || null);
            req.input('sortOrder', sql.Int, data.sortOrder);
            req.input('active', sql.Bit, data.active ? 1 : 0);
        },
    );
    const row = result.recordset?.[0] ?? {};
    if (row.error) return { ok: false, error: row.error };
    return { ok: true, id: row.id };
}

/**
 * A crew's settings for a department-wide role (3.4.0): its own duties text
 * (blank = the role's own is used) and (3.16.2) whether the crew doesn't
 * need the role at all. A field left undefined keeps its current value; the
 * row goes when neither is set.
 *
 * @param {number} roleId
 * @param {number} categoryId
 * @param {{ duties?: string|null, notNeeded?: boolean }} change
 * @returns {Promise<boolean>} False when the role isn't department-wide or the crew doesn't exist.
 */
export async function setCrewRoleOverride(roleId, categoryId, change) {
    const setDuties = change.duties !== undefined;
    const setNotNeeded = change.notNeeded !== undefined;
    const result = await exec(
        `SET XACT_ABORT ON;
         DECLARE @ok BIT = CASE WHEN EXISTS (SELECT 1 FROM dbo.crew_roles WHERE id = @roleId AND category_id IS NULL)
                                 AND EXISTS (SELECT 1 FROM dbo.scheduler_categories WHERE id = @categoryId)
                            THEN 1 ELSE 0 END;
         IF @ok = 1
         BEGIN
             DECLARE @curDuties NVARCHAR(300) = NULL, @curNotNeeded BIT = 0;
             SELECT @curDuties = NULLIF(duties, N''), @curNotNeeded = not_needed
             FROM dbo.crew_role_overrides WHERE role_id = @roleId AND category_id = @categoryId;
             DECLARE @newDuties NVARCHAR(300) = CASE WHEN @setDuties = 1 THEN @duties ELSE @curDuties END;
             DECLARE @newNotNeeded BIT = CASE WHEN @setNotNeeded = 1 THEN @notNeeded ELSE @curNotNeeded END;
             BEGIN TRANSACTION;
             DELETE FROM dbo.crew_role_overrides WHERE role_id = @roleId AND category_id = @categoryId;
             IF @newDuties IS NOT NULL OR @newNotNeeded = 1
                 INSERT INTO dbo.crew_role_overrides (role_id, category_id, duties, not_needed)
                 VALUES (@roleId, @categoryId, ISNULL(@newDuties, N''), @newNotNeeded);
             COMMIT TRANSACTION;
         END
         SELECT @ok AS ok;`,
        (req) => {
            req.input('roleId', sql.Int, roleId);
            req.input('categoryId', sql.Int, categoryId);
            req.input('setDuties', sql.Bit, setDuties ? 1 : 0);
            req.input('duties', sql.NVarChar(300), String(change.duties || '').trim().slice(0, 300) || null);
            req.input('setNotNeeded', sql.Bit, setNotNeeded ? 1 : 0);
            req.input('notNeeded', sql.Bit, change.notNeeded ? 1 : 0);
        },
    );
    return !!result.recordset?.[0]?.ok;
}

/**
 * Put roles in order (3.16.3, dragged on Department Settings → Roles): the
 * ids are one crew's roles (or the department-wide ones) of one tier, in
 * their new order; each gets its place (0, 1, 2…) as its sort order.
 * Row-level security keeps it to the current department.
 *
 * @param {number[]} ids
 * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
 */
export async function setCrewRoleOrder(ids) {
    const result = await exec(
        `SET XACT_ABORT ON;
         DECLARE @list TABLE (pos INT, id INT PRIMARY KEY);
         INSERT INTO @list (pos, id)
         SELECT CAST([key] AS INT), CAST([value] AS INT) FROM OPENJSON(@ids);
         DECLARE @error NVARCHAR(200) = NULL;
         IF (SELECT COUNT(*) FROM dbo.crew_roles r JOIN @list l ON l.id = r.id) <> (SELECT COUNT(*) FROM @list)
             SET @error = N'One of those roles no longer exists. Reload the page.';
         ELSE IF (SELECT COUNT(DISTINCT CONCAT(ISNULL(r.category_id, 0), N'|', r.tier))
                  FROM dbo.crew_roles r JOIN @list l ON l.id = r.id) > 1
             SET @error = N'Roles can only be moved among roles of the same crew and tier.';
         ELSE
             UPDATE r SET sort_order = l.pos
             FROM dbo.crew_roles r JOIN @list l ON l.id = r.id;
         SELECT @error AS error;`,
        (req) => { req.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)); },
    );
    const error = result.recordset?.[0]?.error;
    return error ? { ok: false, error } : { ok: true };
}

/**
 * Delete retired crew roles (3.16.0, roles box maintenance). Only roles
 * that are retired and not used in the active convention year or later
 * (no seat counts, no one placed) can go. A role never used at all is
 * removed (its duties overrides with it); one used in past years is
 * marked deleted instead (deleted_at): it leaves every list but stays in
 * the database, so past years' seats and published schedules keep it.
 * Row-level security keeps it to the current department.
 *
 * @param {number[]} ids
 * @param {string|null} by  Who deleted them.
 * @returns {Promise<{ removed: number, hidden: number,
 *   kept: Array<{ id: number, name: string, reason: 'active'|'in_use' }> }>}
 *   kept: roles left alone (still active, or used this year or later).
 */
export async function deleteRetiredCrewRoles(ids, by) {
    const list = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))].slice(0, 500);
    if (!list.length) return { removed: 0, hidden: 0, kept: [] };
    const result = await exec(
        `SET XACT_ABORT ON;
         DECLARE @year INT = (SELECT TOP 1 year FROM dbo.convention_years WHERE status = N'active' ORDER BY year DESC);
         DECLARE @roles TABLE (id INT PRIMARY KEY, name NVARCHAR(60), active BIT, in_use INT, ever_used BIT);
         INSERT INTO @roles (id, name, active, in_use, ever_used)
         SELECT r.id, r.name, r.active,
                (SELECT COUNT(*)
                 FROM dbo.shift_role_slots rs
                 JOIN dbo.schedule_assignments sa ON sa.id = rs.schedule_assignment_id
                 JOIN dbo.shifts sh               ON sh.id = sa.shift_id
                 JOIN dbo.sessions se             ON se.id = sh.session_id
                 JOIN dbo.convention_days cd      ON cd.id = se.convention_day_id
                 WHERE rs.role_id = r.id AND (@year IS NULL OR cd.year >= @year))
              + (SELECT COUNT(*)
                 FROM dbo.shift_slot_assignments ssa
                 JOIN dbo.convention_days cd ON cd.id = ssa.convention_day_id
                 WHERE ssa.role_id = r.id AND (@year IS NULL OR cd.year >= @year)),
                CASE WHEN EXISTS (SELECT 1 FROM dbo.shift_role_slots x WHERE x.role_id = r.id)
                       OR EXISTS (SELECT 1 FROM dbo.shift_slot_assignments x WHERE x.role_id = r.id)
                       OR EXISTS (SELECT 1 FROM dbo.schedule_publish_snapshots x WHERE x.role_id = r.id)
                     THEN 1 ELSE 0 END
         FROM dbo.crew_roles r
         WHERE r.id IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids))
           AND r.deleted_at IS NULL;

         DECLARE @removed INT = 0, @hidden INT = 0;
         BEGIN TRANSACTION;
         UPDATE r SET r.deleted_at = SYSUTCDATETIME(), r.deleted_by = @by
         FROM dbo.crew_roles r JOIN @roles t ON t.id = r.id
         WHERE t.active = 0 AND t.in_use = 0 AND t.ever_used = 1;
         SET @hidden = @@ROWCOUNT;
         DELETE r FROM dbo.crew_roles r JOIN @roles t ON t.id = r.id
         WHERE t.active = 0 AND t.in_use = 0 AND t.ever_used = 0;
         SET @removed = @@ROWCOUNT;
         COMMIT TRANSACTION;

         SELECT @removed AS removed, @hidden AS hidden;
         SELECT id, name, CASE WHEN active = 1 THEN N'active' ELSE N'in_use' END AS reason
         FROM @roles WHERE active = 1 OR in_use > 0;`,
        (req) => {
            req.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(list));
            req.input('by', sql.NVarChar(200), by || null);
        },
    );
    const [counts = [], kept = []] = result.recordsets || [];
    return {
        removed: Number(counts[0]?.removed) || 0,
        hidden: Number(counts[0]?.hidden) || 0,
        kept: kept.map((k) => ({ id: k.id, name: k.name || '', reason: k.reason })),
    };
}

/**
 * Why the server refused a Scheduler slot save, with the message shown to
 * the person scheduling (3.1.0, TODO #11; role_requirement 3.4.0).
 * @type {Readonly<Record<string, string>>}
 */
export const SLOT_REFUSAL_MESSAGES = Object.freeze({
    no_assignment: 'That shift location no longer exists. Reload the Scheduler.',
    no_slot: "That slot no longer exists — the shift's numbers have changed. Reload the Scheduler.",
    slot_taken: 'Someone is already in that slot. Reload the Scheduler.',
    already_placed: 'This person is already placed on this shift location.',
    not_on_crew: "This person isn't on this shift's crew.",
    role_requirement: "This person doesn't meet what this seat needs.",
    no_account: 'This person needs an Enhanced account (with a password) before they can be scheduled in this department.',
    role_standards: "This person doesn't meet this role's standards.",
});

/**
 * @typedef {object} SlotRoleInfo
 * @property {number} id
 * @property {string} name
 * @property {string} shortLabel
 * @property {'lead'|'assistant'|'member'} tier
 */

/**
 * @typedef {object} RoleRequirement
 * @property {'permission'|'position'} kind
 * @property {string|null} permissionKey  For kind 'permission'.
 * @property {number|null} positionId     For kind 'position'.
 * @property {string|null} positionName   For kind 'position'.
 */

/**
 * @typedef {object} LowerSeat
 * @property {number} roleId
 * @property {string} roleName
 * @property {number} slotIndex
 */

/**
 * Thrown by saveSlotAssignment() when the slot can't take the person.
 * `reason` is a key of SLOT_REFUSAL_MESSAGES; for 'not_on_crew' `crew`
 * names the shift's crew (3.3.0) so the Scheduler can offer to add them.
 * For 'role_requirement' (3.4.0) `role` and `requirement` say what the seat
 * needs, and `lowerSeat` is the first empty seat of a lower role at the same
 * location that the person does qualify for (null when there is none).
 */
export class SlotAssignmentError extends Error {
    /**
     * @param {string} reason
     * @param {{ id: number, name: string }|null} [crew=null]
     * @param {{ role?: SlotRoleInfo|null, requirement?: RoleRequirement|null,
     *           lowerSeat?: LowerSeat|null }} [detail={}]
     */
    constructor(reason, crew = null, detail = {}) {
        super(SLOT_REFUSAL_MESSAGES[reason] || 'That slot could not be saved.');
        this.name = 'SlotAssignmentError';
        /** @type {string} */
        this.reason = reason;
        /** @type {{ id: number, name: string }|null} */
        this.crew = crew;
        /** @type {SlotRoleInfo|null} */
        this.role = detail.role ?? null;
        /** @type {RoleRequirement|null} */
        this.requirement = detail.requirement ?? null;
        /** @type {LowerSeat|null} */
        this.lowerSeat = detail.lowerSeat ?? null;
    }
}

/**
 * Persist a volunteer-to-slot assignment and return the new row id.
 *
 * Seats are by role (3.4.0): the seat is `role_id` + `slot_index`.
 *
 * Checked on the server: the seat must be one the Scheduler grid draws for
 * that location (shift_role_slots: index below the role's Max), it must be
 * empty, and the person must not already be placed on that location
 * (3.1.0). Otherwise throws SlotAssignmentError. The unique indexes
 * uq_ssa_role_slot and uq_ssa_assignment_volunteer catch two saves racing
 * each other.
 *
 * Crew gate (3.3.0): when the shift belongs to a crew the person must be
 * on it (volunteer_crews), or the save is refused with 'not_on_crew'.
 * With `add_to_crew` (the route sends it only for people holding
 * crews.assign) they're added to the crew and placed in one transaction.
 *
 * Role requirement (3.4.0): a role may need a permission (position or
 * grant) or a position. Someone without it is refused with
 * 'role_requirement' — there is no override.
 *
 * Full account (3.14.0): when the department has "Scheduling needs a full
 * account" on (departments.schedule_requires_account), someone without a
 * password is refused with 'no_account' — there is no override.
 *
 * @param {{
 *   schedule_assignment_id: number,
 *   convention_day_id:       number,
 *   volunteer_id:            number,
 *   role_id:                 number,
 *   slot_index:              number,
 *   note?:                   string|null,
 *   duty?:                   string|null,
 *   add_to_crew?:            boolean,
 *   added_by?:               number|null
 * }} data  `duty` (3.4.0): per-person detail for the seat, e.g. "east
 *          entrance"; kept when a person is moved to another seat.
 * @returns {Promise<{ id: number, addedToCrew: boolean, roleId: number|null }>}
 *          The new row id, whether the person was added to the shift's
 *          crew, and the seat's role.
 * @throws {SlotAssignmentError}
 */
export async function saveSlotAssignment(data) {
    let result;
    try {
        result = await exec(
            `SET XACT_ABORT ON;
             DECLARE @reason NVARCHAR(20) = NULL, @newId INT = NULL, @found BIT = 0;
             DECLARE @crewId INT = NULL, @crewName NVARCHAR(100) = NULL, @onCrew BIT = 1;
             DECLARE @cap INT = NULL, @tier VARCHAR(10) = NULL, @tierRank INT = NULL,
                     @roleName NVARCHAR(60) = NULL, @roleShort NVARCHAR(12) = NULL,
                     @reqPerm NVARCHAR(60) = NULL, @reqPos INT = NULL, @reqPosName NVARCHAR(100) = NULL,
                     @qualifies BIT = 1;
             DECLARE @lowRoleId INT = NULL, @lowRoleName NVARCHAR(60) = NULL, @lowIndex INT = NULL;
             -- 3.14.0: the department may require a full account (a password).
             DECLARE @needsAccount BIT = 0;
             IF EXISTS (SELECT 1 FROM dbo.departments d
                        WHERE d.id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
                          AND d.schedule_requires_account = 1)
                AND EXISTS (SELECT 1 FROM dbo.volunteer_in v
                            WHERE v.id = @volId AND v.passwordHash IS NULL)
                 SET @needsAccount = 1;

             SELECT @found    = 1,
                    @crewId   = sc.id,
                    @crewName = sc.name
             FROM dbo.schedule_assignments sa
             JOIN dbo.shifts sh ON sh.id = sa.shift_id
             LEFT JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
             WHERE sa.id = @saId;

             SELECT @cap        = rs.max_count,
                    @tier       = r.tier,
                    @tierRank   = ${roleTierRankSql('r')},
                    @roleName   = r.name,
                    @roleShort  = r.short_label,
                    @reqPerm    = r.required_permission,
                    @reqPos     = r.required_position_id,
                    @reqPosName = p.name,
                    @qualifies  = CASE WHEN ${meetsRoleRequirementSql('@volId', 'r')} THEN 1 ELSE 0 END
             FROM dbo.shift_role_slots rs
             JOIN dbo.crew_roles r ON r.id = rs.role_id
             LEFT JOIN dbo.positions p ON p.id = r.required_position_id
             WHERE rs.schedule_assignment_id = @saId AND rs.role_id = @roleId;

             IF @crewId IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM dbo.volunteer_crews
                                WHERE volunteer_id = @volId AND category_id = @crewId)
                 SET @onCrew = 0;

             IF @found = 0
                 SET @reason = N'no_assignment';
             ELSE IF @cap IS NULL OR @slotIndex < 0 OR @slotIndex >= @cap
                 SET @reason = N'no_slot';
             ELSE IF EXISTS (SELECT 1 FROM dbo.shift_slot_assignments
                             WHERE schedule_assignment_id = @saId
                               AND role_id = @roleId AND slot_index = @slotIndex)
                 SET @reason = N'slot_taken';
             ELSE IF EXISTS (SELECT 1 FROM dbo.shift_slot_assignments
                             WHERE schedule_assignment_id = @saId AND volunteer_id = @volId)
                 SET @reason = N'already_placed';
             ELSE IF @needsAccount = 1
                 SET @reason = N'no_account';
             ELSE IF @onCrew = 0 AND @addToCrew = 0
                 SET @reason = N'not_on_crew';
             ELSE IF @qualifies = 0
             BEGIN
                 SET @reason = N'role_requirement';
                 -- First empty seat of a lower role (or another member role)
                 -- at this location that the person does qualify for.
                 SELECT TOP 1 @lowRoleId = c.role_id, @lowRoleName = c.name, @lowIndex = n.i
                 FROM (SELECT rs.role_id, rs.max_count, r.name, r.tier, r.sort_order,
                              r.category_id, ${roleTierRankSql('r')} AS tier_rank,
                              CASE WHEN ${meetsRoleRequirementSql('@volId', 'r')} THEN 1 ELSE 0 END AS ok
                       FROM dbo.shift_role_slots rs
                       JOIN dbo.crew_roles r ON r.id = rs.role_id
                       WHERE rs.schedule_assignment_id = @saId
                         AND rs.role_id <> @roleId) c
                 CROSS APPLY (SELECT TOP (c.max_count)
                                     ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) - 1 AS i
                              FROM sys.all_columns) n
                 WHERE c.ok = 1
                   AND (c.tier_rank > @tierRank OR (c.tier_rank = @tierRank AND c.tier = 'member'))
                   AND NOT EXISTS (SELECT 1 FROM dbo.shift_slot_assignments x
                                   WHERE x.schedule_assignment_id = @saId
                                     AND x.role_id = c.role_id AND x.slot_index = n.i)
                 ORDER BY c.tier_rank, CASE WHEN c.category_id IS NULL THEN 1 ELSE 0 END,
                          c.sort_order, c.role_id, n.i;
             END
             ELSE
             BEGIN
                 BEGIN TRANSACTION;
                 IF @onCrew = 0
                     INSERT INTO dbo.volunteer_crews (volunteer_id, category_id, department_id, added_by)
                     SELECT @volId, sc.id, sc.department_id, @addedBy
                     FROM dbo.scheduler_categories sc
                     WHERE sc.id = @crewId;
                 DECLARE @ins TABLE (id INT);
                 INSERT INTO dbo.shift_slot_assignments
                     (schedule_assignment_id, convention_day_id, volunteer_id, role_id, slot_index, note, duty)
                 OUTPUT INSERTED.id INTO @ins
                 VALUES (@saId, @cdId, @volId, @roleId, @slotIndex, @note, @duty);
                 SELECT @newId = id FROM @ins;
                 COMMIT TRANSACTION;
             END

             SELECT @reason AS reason, @newId AS id, @crewId AS crew_id, @crewName AS crew_name,
                    CAST(CASE WHEN @newId IS NOT NULL AND @onCrew = 0 THEN 1 ELSE 0 END AS BIT) AS added_to_crew,
                    @roleId AS role_id, @roleName AS role_name, @roleShort AS role_short, @tier AS role_tier,
                    @reqPerm AS req_permission, @reqPos AS req_position_id, @reqPosName AS req_position_name,
                    @lowRoleId AS low_role_id, @lowRoleName AS low_role_name, @lowIndex AS low_index;`,
            (req) => {
                req.input('saId', sql.Int, data.schedule_assignment_id);
                req.input('cdId', sql.Int, data.convention_day_id);
                req.input('volId', sql.Int, data.volunteer_id);
                req.input('roleId', sql.Int, Number.isInteger(data.role_id) ? data.role_id : null);
                req.input('slotIndex', sql.Int, data.slot_index);
                req.input('note', sql.NVarChar(500), data.note || null);
                req.input('duty', sql.NVarChar(200), String(data.duty || '').trim().slice(0, 200) || null);
                req.input('addToCrew', sql.Bit, data.add_to_crew ? 1 : 0);
                req.input('addedBy', sql.Int, Number.isInteger(data.added_by) ? data.added_by : null);
            },
        );
    } catch (err) {
        // A second save raced this one past the checks: unique key 2601 / 2627.
        const number = /** @type {any} */ (err)?.number ?? /** @type {any} */ (err)?.originalError?.info?.number;
        if (number === 2601 || number === 2627) {
            const msg = String(/** @type {any} */ (err)?.message || '');
            throw new SlotAssignmentError(msg.includes('uq_ssa_assignment_volunteer') ? 'already_placed' : 'slot_taken');
        }
        throw err;
    }
    const row = result.recordset?.[0] ?? {};
    if (row.reason) {
        /** @type {SlotRoleInfo|null} */
        const role = row.role_id
            ? { id: row.role_id, name: row.role_name || '', shortLabel: row.role_short || '', tier: row.role_tier }
            : null;
        /** @type {RoleRequirement|null} */
        let requirement = null;
        if (row.req_permission) {
            requirement = { kind: 'permission', permissionKey: row.req_permission, positionId: null, positionName: null };
        } else if (row.req_position_id) {
            requirement = {
                kind: 'position', permissionKey: null,
                positionId: row.req_position_id, positionName: row.req_position_name || '',
            };
        }
        throw new SlotAssignmentError(
            row.reason,
            row.reason === 'not_on_crew' ? { id: row.crew_id, name: row.crew_name || '' } : null,
            row.reason === 'role_requirement'
                ? {
                    role,
                    requirement,
                    lowerSeat: row.low_role_id
                        ? {
                            roleId: row.low_role_id,
                            roleName: row.low_role_name || '',
                            slotIndex: row.low_index,
                        }
                        : null,
                }
                : {},
        );
    }
    if (!row.id) throw new Error('INSERT shift_slot_assignments did not return id.');
    return { id: row.id, addedToCrew: !!row.added_to_crew, roleId: row.role_id ?? null };
}

/**
 * Set (or clear, with an empty value) the duty on one seat (3.4.0): the
 * per-person detail a role doesn't say, e.g. "east entrance". At most 200
 * characters.
 *
 * @param {number} id     shift_slot_assignments.id
 * @param {string|null} duty
 * @returns {Promise<boolean>} True when the seat exists.
 */
export async function setSlotDuty(id, duty) {
    const result = await exec(
        `UPDATE dbo.shift_slot_assignments SET duty = @duty WHERE id = @id;
         SELECT @@ROWCOUNT AS n;`,
        (req) => {
            req.input('id', sql.Int, id);
            req.input('duty', sql.NVarChar(200), String(duty || '').trim().slice(0, 200) || null);
        },
    );
    return Number(result.recordset?.[0]?.n) > 0;
}

/**
 * A crew role's name and requirement (3.4.0), or null when there is no such
 * role in the current department.
 *
 * @param {number} roleId
 * @returns {Promise<{ id: number, name: string, requirement: RoleRequirement|null }|null>}
 */
export async function getCrewRoleRequirement(roleId) {
    const result = await exec(
        `SELECT r.id, r.name, r.required_permission, r.required_position_id, p.name AS position_name
         FROM dbo.crew_roles r
         LEFT JOIN dbo.positions p ON p.id = r.required_position_id
         WHERE r.id = @roleId;`,
        (req) => req.input('roleId', sql.Int, roleId),
    );
    const r = result.recordset?.[0];
    if (!r) return null;
    /** @type {RoleRequirement|null} */
    let requirement = null;
    if (r.required_permission) {
        requirement = { kind: 'permission', permissionKey: r.required_permission, positionId: null, positionName: null };
    } else if (r.required_position_id) {
        requirement = {
            kind: 'position', permissionKey: null,
            positionId: r.required_position_id, positionName: r.position_name || '',
        };
    }
    return { id: r.id, name: r.name || '', requirement };
}

/**
 * Remove a slot assignment by its primary key.
 *
 * @param {number} id
 * @returns {Promise<boolean>}
 */
export async function deleteSlotAssignment(id) {
    const result = await exec(
        `DELETE FROM dbo.shift_slot_assignments WHERE id = @id;`,
        (req) => req.input('id', sql.Int, id),
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Fetch all slot assignments for a convention day, joined with volunteer names
 * and current attendance status.
 *
 * @param {number} dayId
 * @returns {Promise<Array<{
 *   id: number,
 *   schedule_assignment_id: number,
 *   volunteer_id: number,
 *   firstName: string,
 *   lastName:  string,
 *   role_id:    number,      the seat's crew role (3.4.0)
 *   slot_index: number,
 *   duty:       string|null, per-person duty (3.4.0)
 *   note:       string|null,
 *   attended:   boolean,
 * }>>}
 */
export async function getSlotAssignmentsByDay(dayId) {
    const result = await exec(
        `SELECT
             ssa.id,
             ssa.schedule_assignment_id,
             ssa.volunteer_id,
             v.firstName,
             v.lastName,
             ssa.role_id,
             ssa.slot_index,
             ssa.duty,
             ssa.note,
             CASE WHEN att.volunteer_id IS NOT NULL THEN 1 ELSE 0 END AS attended
         FROM dbo.shift_slot_assignments ssa
         JOIN dbo.volunteer_in v ON v.id = ssa.volunteer_id
         JOIN dbo.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
         LEFT JOIN dbo.attendance att
             ON att.volunteer_id      = ssa.volunteer_id
            AND att.convention_day_id = @dayId
            AND att.shift_id          = sa.shift_id
            AND att.attended          = 1
         WHERE ssa.convention_day_id = @dayId
         ORDER BY ssa.schedule_assignment_id, ssa.role_id, ssa.slot_index;`,
        (req) => req.input('dayId', sql.Int, dayId),
    );
    return (result.recordset || []).map((r) => ({ ...r, attended: !!r.attended }));
}

/**
 * Fetch attended volunteer+shift pairs for a convention day.
 * Lightweight — used by the scheduler attendance poller.
 *
 * @param {number} dayId
 * @returns {Promise<Array<{ volunteer_id: number, shift_id: number }>>}
 */
export async function getAttendanceByDay(dayId) {
    const result = await exec(
        `SELECT volunteer_id, shift_id
         FROM dbo.attendance
         WHERE convention_day_id = @dayId
           AND attended = 1;`,
        (req) => req.input('dayId', sql.Int, dayId),
    );
    return result.recordset || [];
}

// ============================================================
// SCHEDULE PUBLISH
// ============================================================

/**
 * Whether two overlapping shifts allow the same person on both (3.1.0,
 * shift_double_booking): true when either shift lists the other's crew.
 * A shift listing its own crew allows overlaps within that crew. Shared by
 * the Schedule Report, Volunteer Schedule and publish texts so they agree.
 *
 * @param {{ dept_key?: string|null, double_booking?: string[] }} a
 * @param {{ dept_key?: string|null, double_booking?: string[] }} b
 * @returns {boolean}
 */
export function overlapAllowedByCrews(a, b) {
    return (!!b.dept_key && (a.double_booking || []).includes(b.dept_key)) ||
        (!!a.dept_key && (b.double_booking || []).includes(a.dept_key));
}

/**
 * Mark the assignments of one person on one day that overlap each other
 * (3.1.0). On each one that overlaps it sets:
 *   - `overlap_with`  — "Crew · Shift" names of every overlapping shift;
 *   - `double_with`   — the ones the shifts allow (double booked);
 *   - `conflict_with` — the ones they don't (a scheduling conflict);
 *   - `overlap_kind`  — 'conflict' if any overlap isn't allowed, else 'double'.
 * Lists are joined with ", "; an empty list is left unset. Assignments
 * without `dept_key` / `double_booking` count as not allowed.
 *
 * @param {Array<{ start_mins?: number|null, end_mins?: number|null,
 *                 dept_key?: string|null, double_booking?: string[],
 *                 dept_name?: string, crew_name?: string, shift_label?: string,
 *                 overlap_with?: string, double_with?: string,
 *                 conflict_with?: string, overlap_kind?: string }>} assignments
 * @returns {boolean} Whether any overlap was found.
 */
export function markOverlappingAssignments(assignments) {
    /** @param {object} b @returns {string} */
    const nameOf = (b) => {
        const crew = b.dept_name || b.crew_name || '';
        return crew ? `${crew} · ${b.shift_label}` : String(b.shift_label ?? '');
    };
    let any = false;
    for (const a of assignments) {
        if (a.start_mins == null || a.end_mins == null) continue;
        const others = assignments.filter((b) =>
            b !== a && b.start_mins != null && b.end_mins != null &&
            b.start_mins < a.end_mins && a.start_mins < b.end_mins);
        if (others.length === 0) continue;
        any = true;
        const allowed = others.filter((b) => overlapAllowedByCrews(a, b));
        const conflicts = others.filter((b) => !allowed.includes(b));
        a.overlap_with = others.map(nameOf).join(', ');
        if (allowed.length) a.double_with = allowed.map(nameOf).join(', ');
        if (conflicts.length) a.conflict_with = conflicts.map(nameOf).join(', ');
        a.overlap_kind = conflicts.length ? 'conflict' : 'double';
    }
    return any;
}

/**
 * Minutes after midnight of an mssql TIME (epoch-anchored Date), or null.
 *
 * @param {Date|string|null} t
 * @returns {number|null}
 */
function timeToMins(t) {
    if (!t) return null;
    const d = t instanceof Date ? t : new Date(t);
    if (Number.isNaN(d.getTime())) return null;
    return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/**
 * Fetch all notification recipients for a schedule publish event.
 *
 * Returns the UNION of:
 *   - Oversight: members holding alerts.receivePublishNotices (Overseer and
 *     up by default; phase 3d-5), stamped isOversight
 *   - All volunteers scheduled for the day (personalised with shift list)
 *
 * Volunteers in both groups receive one personalised message. Each
 * recipient carries smsOptedIn (volunteer_in.sms_opted_in): schedule texts
 * go only to people who opted in, like shift reminders.
 *
 * @param {number} dayId
 * @returns {Promise<{ recipients: Array<object> }>}
 */
export async function getPublishNotificationData(dayId) {
    // ── Oversight (alerts.receivePublishNotices) with a contact method ──
    const overseerResult = await exec(`
        SELECT v.id, v.firstName, v.lastName, v.email, v.phone, v.smsCapable,
               CAST(ISNULL(v.sms_opted_in, 0) AS BIT) AS sms_opted_in
        FROM dbo.volunteer_in v
        JOIN dbo.department_members m
          ON m.volunteer_id = v.id AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
        WHERE m.active_current_year  = 1
          AND v.registration_status  = 'completed'
          AND ${holdsPermissionSql('v.id', '@permKey')}
          AND (v.email IS NOT NULL OR v.phone IS NOT NULL)
        ORDER BY v.lastName, v.firstName;
    `, (req) => req.input('permKey', sql.NVarChar(64), 'alerts.receivePublishNotices'));

    // ── Scheduled volunteers for this day ──────────────────────────
    const scheduledResult = await exec(`
        SELECT
            v.id,
            v.firstName,
            v.lastName,
            v.email,
            v.phone,
            v.smsCapable,
            CAST(ISNULL(v.sms_opted_in, 0) AS BIT) AS sms_opted_in,
            sh.label        AS shift_label,
            sh.start_time   AS shift_start,
            sh.end_time     AS shift_end,
            lt.name         AS location_name,
            sc.name         AS crew_name,
            sc.dept_key,
            (SELECT STRING_AGG(dsc.dept_key, ',')
             FROM dbo.shift_double_booking db
             JOIN dbo.scheduler_categories dsc ON dsc.id = db.category_id
             WHERE db.shift_id = sh.id) AS double_booking_keys,
            ${seatRoleSelectSql('ssa', 'sa', 'cr')}
        FROM dbo.shift_slot_assignments ssa
        JOIN dbo.volunteer_in v
            ON v.id = ssa.volunteer_id
           AND (v.email IS NOT NULL OR v.phone IS NOT NULL)
        JOIN dbo.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
        JOIN dbo.shifts sh               ON sh.id = sa.shift_id
        LEFT JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
        JOIN dbo.locations_tasks lt      ON lt.id = sa.location_task_id
        LEFT JOIN dbo.crew_roles cr      ON cr.id = ssa.role_id
        WHERE ssa.convention_day_id = @dayId
        ORDER BY v.lastName, v.firstName, sh.start_time;
    `, (req) => req.input('dayId', sql.Int, dayId));

    // ── Format TIME columns ─────────────────────────────────────────
    /**
     * @param {Date|null} t
     * @returns {string}
     */
    function fmtT(t) {
        if (!t) return '';
        const d = t instanceof Date ? t : new Date(t);
        const h = d.getUTCHours(), m = d.getUTCMinutes();
        return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
    }

    // ── Build scheduled-volunteer map ───────────────────────────────
    /** @type {Map<number, { vol: object, assignments: object[] }>} */
    const scheduledMap = new Map();
    for (const r of scheduledResult.recordset || []) {
        if (!scheduledMap.has(r.id)) {
            scheduledMap.set(r.id, { vol: r, assignments: [] });
        }
        scheduledMap.get(r.id).assignments.push({
            shift_label: r.shift_label || '',
            location_name: r.location_name || '',
            crew_name: r.crew_name || '',
            dept_key: r.dept_key || null,
            double_booking: String(r.double_booking_keys || '')
                .split(',').map((k) => k.trim()).filter(Boolean),
            start_time: fmtT(r.shift_start),
            end_time: fmtT(r.shift_end),
            start_mins: timeToMins(r.shift_start),
            end_mins: timeToMins(r.shift_end),
            ...seatRoleFields(r),
        });
    }
    // Volunteers are told about overlapping shifts (3.1.0).
    for (const { assignments } of scheduledMap.values()) {
        markOverlappingAssignments(assignments);
    }

    // ── Merge into deduplicated recipient list ──────────────────────
    /** @type {Map<number, object>} */
    const recipientMap = new Map();

    for (const [id, { vol, assignments }] of scheduledMap) {
        recipientMap.set(id, {
            id: vol.id,
            firstName: vol.firstName || '',
            lastName: vol.lastName || '',
            email: vol.email || null,
            phone: vol.phone || null,
            smsCapable: !!vol.smsCapable,
            smsOptedIn: vol.sms_opted_in === true || vol.sms_opted_in === 1,
            assignments,
        });
    }

    for (const v of overseerResult.recordset || []) {
        if (!recipientMap.has(v.id)) {
            recipientMap.set(v.id, {
                id: v.id,
                firstName: v.firstName || '',
                lastName: v.lastName || '',
                email: v.email || null,
                phone: v.phone || null,
                smsCapable: !!v.smsCapable,
                smsOptedIn: v.sms_opted_in === true || v.sms_opted_in === 1,
                isOversight: true,
                assignments: [],
            });
        } else {
            // Oversight member who is also scheduled — stamp the flag onto the
            // existing entry so differential mode always includes them.
            recipientMap.get(v.id).isOversight = true;
        }
    }

    return { recipients: Array.from(recipientMap.values()) };
}

/**
 * Record a completed schedule publish event in dbo.schedule_publishes.
 *
 * @param {{
 *   dayId:            number,
 *   publishedBy:      string,
 *   sharePointUrl:    string,
 *   filename:         string,
 *   emailSent:        number,
 *   smsSent:          number,
 *   runId?:           string|null,   the publish job (message_deliveries.run_id)
 *   totalRecipients:  number,
 * }} data
 * @returns {Promise<number>} New row id.
 */
export async function recordSchedulePublish(data) {
    const result = await exec(`
        INSERT INTO dbo.schedule_publishes
            (convention_day_id, published_by, sharepoint_url,
             filename, email_sent, sms_sent, total_recipients, run_id)
        OUTPUT INSERTED.id
        VALUES
            (@dayId, @publishedBy, @sharePointUrl,
             @filename, @emailSent, @smsSent, @totalRecipients, @runId);
    `, (req) => {
        req.input('runId', sql.NVarChar(64), data.runId || null);
        req.input('dayId', sql.Int, data.dayId);
        req.input('publishedBy', sql.NVarChar(100), data.publishedBy || null);
        req.input('sharePointUrl', sql.NVarChar(1000), data.sharePointUrl || null);
        req.input('filename', sql.NVarChar(255), data.filename || null);
        req.input('emailSent', sql.Int, data.emailSent ?? 0);
        req.input('smsSent', sql.Int, data.smsSent ?? 0);
        req.input('totalRecipients', sql.Int, data.totalRecipients ?? 0);
    });
    return result.recordset?.[0]?.id;
}

// ─────────────────────────────────────────────────────────────
// SCHEDULE PUBLISH SNAPSHOTS
// ─────────────────────────────────────────────────────────────

/**
 * Return the raw assignment rows for a convention day, suitable for
 * saving as a publish snapshot and diffing against a prior one.
 * Each row uniquely identifies one volunteer-slot assignment by its
 * foreign-key triple: (volunteer_id, shift_id, location_task_id), and
 * carries the seat's role (3.4.0) so a role change re-notifies.
 *
 * @param {number} dayId
 * @returns {Promise<Array<{
 *   volunteer_id:     number,
 *   shift_id:         number,
 *   location_task_id: number,
 *   role_id:          number,
 * }>>}
 */
export async function getCurrentAssignmentSnapshot(dayId) {
    const result = await exec(
        `SELECT
             ssa.volunteer_id,
             sa.shift_id,
             sa.location_task_id,
             ssa.role_id
         FROM dbo.shift_slot_assignments ssa
         JOIN dbo.schedule_assignments sa
             ON sa.id = ssa.schedule_assignment_id
         WHERE ssa.convention_day_id = @dayId;`,
        (req) => req.input('dayId', sql.Int, dayId),
    );
    return result.recordset || [];
}

/**
 * Return the assignment snapshot from the most recent successful publish
 * for a given convention day, including readable labels and volunteer
 * contact details needed to notify removed volunteers.
 *
 * Returns an empty array when the day has never been published.
 *
 * @param {number} dayId
 * @returns {Promise<Array<{
 *   volunteer_id:     number,
 *   shift_id:         number,
 *   location_task_id: number,
 *   role_id:          number|null,
 *   role_name:        string|null,
 *   role_short:       string|null,
 *   role_tier:        string|null,
 *   shift_label:      string,
 *   shift_start:      Date|null,
 *   shift_end:        Date|null,
 *   location_name:    string,
 *   firstName:        string,
 *   lastName:         string,
 *   email:            string|null,
 *   phone:            string|null,
 *   smsCapable:       boolean,
 *   sms_opted_in:     boolean,
 * }>>}
 */
export async function getLastPublishSnapshot(dayId) {
    const lastPublish = await exec(
        `SELECT TOP 1 id
         FROM dbo.schedule_publishes
         WHERE convention_day_id = @dayId
         ORDER BY id DESC;`,
        (req) => req.input('dayId', sql.Int, dayId),
    );

    const row = lastPublish.recordset?.[0];
    if (!row) return [];

    const result = await exec(
        `SELECT
             sps.volunteer_id,
             sps.shift_id,
             sps.location_task_id,
             sps.role_id,
             cr.name       AS role_name,
             cr.short_label AS role_short,
             cr.tier       AS role_tier,
             sh.label      AS shift_label,
             sh.start_time AS shift_start,
             sh.end_time   AS shift_end,
             lt.name       AS location_name,
             v.firstName,
             v.lastName,
             v.email,
             v.phone,
             v.smsCapable,
             CAST(ISNULL(v.sms_opted_in, 0) AS BIT) AS sms_opted_in
         FROM dbo.schedule_publish_snapshots sps
         JOIN dbo.shifts sh          ON sh.id = sps.shift_id
         JOIN dbo.locations_tasks lt ON lt.id = sps.location_task_id
         JOIN dbo.volunteer_in v     ON v.id  = sps.volunteer_id
         LEFT JOIN dbo.crew_roles cr ON cr.id = sps.role_id
         WHERE sps.publish_id = @publishId;`,
        (req) => req.input('publishId', sql.Int, row.id),
    );

    return result.recordset || [];
}

/**
 * Persist the assignment rows captured at publish time as a snapshot
 * linked to the given publish record.
 *
 * Rows are written in batched INSERTs, chunked to stay under SQL Server's
 * 2100-parameter limit (4 params per row plus the publish id).
 *
 * @param {number} publishId - FK → dbo.schedule_publishes.id
 * @param {Array<{
 *   volunteer_id:     number,
 *   shift_id:         number,
 *   location_task_id: number,
 *   role_id:          number|null,
 * }>} rows
 * @returns {Promise<void>}
 */
export async function savePublishSnapshot(publishId, rows) {
    if (!rows.length) return;

    const CHUNK_SIZE = 400; // 400 rows × 4 params + 1 = 1601, under the 2100 limit
    for (let start = 0; start < rows.length; start += CHUNK_SIZE) {
        const chunk = rows.slice(start, start + CHUNK_SIZE);
        const valuesSql = chunk
            .map(
                (_, i) =>
                    `(@publishId, @volunteerId${i}, @shiftId${i}, @locationTaskId${i}, @roleId${i})`,
            )
            .join(', ');

        await exec(
            `INSERT INTO dbo.schedule_publish_snapshots
                 (publish_id, volunteer_id, shift_id, location_task_id, role_id)
             VALUES ${valuesSql};`,
            (req) => {
                req.input('publishId', sql.Int, publishId);
                chunk.forEach((r, i) => {
                    req.input(`volunteerId${i}`, sql.Int, r.volunteer_id);
                    req.input(`shiftId${i}`, sql.Int, r.shift_id);
                    req.input(`locationTaskId${i}`, sql.Int, r.location_task_id);
                    req.input(`roleId${i}`, sql.Int, r.role_id ?? null);
                });
            },
        );
    }
}

/**
 * Return the most recent publish record for each convention day that
 * has been published at least once.
 *
 * Used by GET /api/scheduler/publish-history to populate the publish
 * modal's last-published timestamps.
 *
 * @returns {Promise<Array<{
 *   convention_day_id: number,
 *   published_at:      Date|null,
 *   filename:          string,
 *   run_id:            string|null,   the publish job (message_deliveries)
 * }>>}
 */
export async function getPublishHistory() {
    const result = await exec(
        `SELECT
             sp.convention_day_id,
             sp.published_at,
             sp.filename,
             sp.run_id
         FROM dbo.schedule_publishes sp
         INNER JOIN (
             SELECT convention_day_id, MAX(id) AS latest_id
             FROM   dbo.schedule_publishes
             GROUP BY convention_day_id
         ) latest ON latest.latest_id = sp.id
         ORDER BY sp.convention_day_id;`,
    );
    return result.recordset || [];
}

// ─────────────────────────────────────────────────────────────
// MESSAGE DELIVERIES (publish delivery tracking)
// ─────────────────────────────────────────────────────────────

/**
 * Record one message the app sent (dbo.message_deliveries), in the current
 * department. Texts start as Twilio reported them at send time (usually
 * 'accepted' or 'queued') and are updated by the status webhook.
 *
 * @param {{
 *   source:         string,          e.g. 'publish'
 *   runId:          string|null,     the publish job id
 *   volunteerId:    number|null,
 *   recipientName:  string|null,
 *   channel:        'email'|'sms',
 *   address:        string|null,     email or phone used
 *   providerSid?:   string|null,     Twilio message SID
 *   status:         string,          one of the CK_md_status values
 *   errorCode?:     number|null,
 *   errorMessage?:  string|null,
 * }} d
 * @returns {Promise<void>}
 */
export async function recordMessageDelivery(d) {
    await exec(
        `INSERT INTO dbo.message_deliveries
             (department_id, source, run_id, volunteer_id, recipient_name, channel, address,
              provider_sid, status, error_code, error_message)
         VALUES (CAST(SESSION_CONTEXT(N'department_id') AS INT), @source, @runId, @volunteerId, @name,
                 @channel, @address, @sid, @status, @errorCode, @errorMessage);`,
        (req) => {
            req.input('source', sql.NVarChar(32), d.source);
            req.input('runId', sql.NVarChar(64), d.runId || null);
            req.input('volunteerId', sql.Int, d.volunteerId ?? null);
            req.input('name', sql.NVarChar(200), d.recipientName ? String(d.recipientName).slice(0, 200) : null);
            req.input('channel', sql.VarChar(10), d.channel);
            req.input('address', sql.NVarChar(320), d.address ? String(d.address).slice(0, 320) : null);
            req.input('sid', sql.VarChar(64), d.providerSid || null);
            req.input('status', sql.VarChar(20), d.status);
            req.input('errorCode', sql.Int, d.errorCode ?? null);
            req.input('errorMessage', sql.NVarChar(400), d.errorMessage ? String(d.errorMessage).slice(0, 400) : null);
        },
    );
}

/** Twilio status order, so a late callback never moves a message backwards. */
const DELIVERY_STATUS_RANK = Object.freeze({
    not_tracked: 0, queued: 1, accepted: 1, sending: 2, sent: 3,
    delivered: 4, undelivered: 4, failed: 4,
});

/**
 * Apply a Twilio status callback to its message_deliveries row, found by
 * Twilio's message SID. Final states (delivered / undelivered / failed) are
 * never replaced by an earlier one arriving late.
 *
 * Runs in the webhook's system scope (any department).
 *
 * @param {{ sid: string, status: string, errorCode: number|null, errorMessage: string|null }} u
 * @returns {Promise<{ volunteerId: number|null, departmentId: number } | null>}
 *          The updated row, or null when no row matched or the status was stale.
 */
export async function updateMessageDeliveryStatus(u) {
    const rank = DELIVERY_STATUS_RANK[u.status];
    if (rank === undefined) return null;
    const result = await exec(
        `UPDATE dbo.message_deliveries
         SET status = @status,
             error_code = COALESCE(@errorCode, error_code),
             error_message = COALESCE(@errorMessage, error_message),
             updated_at = SYSUTCDATETIME()
         OUTPUT INSERTED.volunteer_id, INSERTED.department_id
         WHERE provider_sid = @sid
           AND CASE status WHEN 'delivered' THEN 4 WHEN 'undelivered' THEN 4 WHEN 'failed' THEN 4
                           WHEN 'sent' THEN 3 WHEN 'sending' THEN 2 ELSE 1 END <= @rank;`,
        (req) => {
            req.input('sid', sql.VarChar(64), u.sid);
            req.input('status', sql.VarChar(20), u.status);
            req.input('rank', sql.Int, rank);
            req.input('errorCode', sql.Int, u.errorCode ?? null);
            req.input('errorMessage', sql.NVarChar(400), u.errorMessage ? String(u.errorMessage).slice(0, 400) : null);
        },
    );
    const row = result.recordset?.[0];
    return row ? { volunteerId: row.volunteer_id ?? null, departmentId: row.department_id } : null;
}

/**
 * Mark a volunteer as opted out of texts (volunteer_in.sms_opted_in = 0),
 * when Twilio reports error 21610 (they replied STOP to the messaging
 * service), so the app matches Twilio even if the STOP reply itself was
 * missed. START later turns it back on through the incoming-SMS webhook.
 *
 * @param {number} volunteerId
 * @returns {Promise<void>}
 */
export async function markVolunteerSmsOptedOut(volunteerId) {
    await exec(
        `UPDATE dbo.volunteer_in
         SET sms_opted_in = 0, last_updated = SYSUTCDATETIME()
         WHERE id = @id AND ISNULL(sms_opted_in, 0) = 1;`,
        (req) => req.input('id', sql.Int, volunteerId),
    );
}

/**
 * Delivery summary for publish runs (message_deliveries by run_id), in the
 * current department: counts per channel and status, plus the people whose
 * message failed.
 *
 * @param {string[]} runIds
 * @returns {Promise<Record<string, {
 *   email: { sent: number, failed: number },
 *   sms: { delivered: number, pending: number, failed: number, untracked: number },
 *   failures: Array<{ name: string, channel: string, errorCode: number|null, errorMessage: string|null }>,
 * }>>}  keyed by run id; runs with no rows are left out.
 */
export async function getDeliverySummaries(runIds) {
    const ids = [...new Set((runIds || []).filter(Boolean))].slice(0, 100);
    if (!ids.length) return {};
    const result = await exec(
        `SELECT md.run_id, md.channel, md.status, md.recipient_name, md.error_code, md.error_message
         FROM dbo.message_deliveries md
         WHERE md.run_id IN (SELECT [value] FROM OPENJSON(@ids))
         ORDER BY md.recipient_name;`,
        (req) => req.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)),
    );

    /** @type {Record<string, any>} */
    const out = {};
    for (const r of result.recordset || []) {
        const s = (out[r.run_id] ??= {
            email: { sent: 0, failed: 0 },
            sms: { delivered: 0, pending: 0, failed: 0, untracked: 0 },
            failures: [],
        });
        const failed = r.status === 'failed' || r.status === 'undelivered';
        if (r.channel === 'email') {
            if (failed) s.email.failed++; else s.email.sent++;
        } else if (r.status === 'delivered') {
            s.sms.delivered++;
        } else if (failed) {
            s.sms.failed++;
        } else if (r.status === 'not_tracked') {
            s.sms.untracked++;
        } else {
            s.sms.pending++;
        }
        if (failed) {
            s.failures.push({
                name: r.recipient_name || 'Unknown',
                channel: r.channel,
                errorCode: r.error_code ?? null,
                errorMessage: r.error_message ?? null,
            });
        }
    }
    return out;
}

// -----------------------------------------------------------------
// MAGIC LOGIN TOKENS
// -----------------------------------------------------------------

/**
 * Create a new magic login token record for a volunteer.
 * The raw token itself is never stored -- only its hash.
 *
 * @param {{
 *   volunteerId: number,
 *   tokenHash:   string,
 *   label:       string|null,
 *   expiresAt:   Date|null,
 * }} data
 * @returns {Promise<number>} New row id.
 */
export async function createMagicLoginToken(data) {
    const result = await exec(`
        INSERT INTO dbo.magic_login_tokens
            (volunteer_id, token_hash, label, expires_at)
        OUTPUT INSERTED.id
        VALUES
            (@volunteerId, @tokenHash, @label, @expiresAt);
    `, (req) => {
        req.input('volunteerId', sql.Int, data.volunteerId);
        req.input('tokenHash', sql.Char(64), data.tokenHash);
        req.input('label', sql.NVarChar(100), data.label || null);
        req.input('expiresAt', sql.DateTime2, data.expiresAt || null);
    });
    return result.recordset?.[0]?.id;
}

/**
 * Look up an active (non-revoked, non-expired) magic login token by
 * its hash, for an account that is neither archived nor deleted, joined to the volunteer fields needed to establish a
 * session -- field names deliberately match what the password login
 * query returns so both can flow through the same session-setting
 * helper in accountRoutes.js.
 *
 * @param {string} tokenHash
 * @returns {Promise<object|null>}
 */
export async function getActiveMagicLoginTokenByHash(tokenHash) {
    const result = await exec(`
        SELECT
            mlt.id AS tokenId, mlt.expires_at, mlt.revoked_at,
            v.id, v.email, v.firstName, v.lastName,
            v.registration_status, v.account_status
        FROM dbo.magic_login_tokens mlt
        JOIN dbo.volunteer_in v ON v.id = mlt.volunteer_id
        WHERE mlt.token_hash = @tokenHash
          AND mlt.revoked_at IS NULL
          AND v.registration_status NOT IN ('archived', 'deleted')
          AND (mlt.expires_at IS NULL OR mlt.expires_at > SYSUTCDATETIME());
    `, (req) => req.input('tokenHash', sql.Char(64), tokenHash));
    return result.recordset?.[0] || null;
}

/**
 * Stamp last_used_at on a magic login token after a successful login.
 *
 * @param {number} tokenId
 * @returns {Promise<void>}
 */
export async function touchMagicLoginToken(tokenId) {
    await exec(
        `UPDATE dbo.magic_login_tokens SET last_used_at = SYSUTCDATETIME() WHERE id = @id;`,
        (req) => req.input('id', sql.Int, tokenId),
    );
}

/**
 * Revoke a magic login token, immediately invalidating it.
 *
 * @param {number} tokenId
 * @returns {Promise<boolean>} True if a row was revoked.
 */
export async function revokeMagicLoginToken(tokenId) {
    const result = await exec(
        `UPDATE dbo.magic_login_tokens SET revoked_at = SYSUTCDATETIME()
         WHERE id = @id AND revoked_at IS NULL;`,
        (req) => req.input('id', sql.Int, tokenId),
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * List all magic login tokens for a volunteer (active and revoked),
 * most recent first. Useful for auditing which printed QR codes are
 * still live.
 *
 * @param {number} volunteerId
 * @returns {Promise<Array<object>>}
 */
export async function listMagicLoginTokensForVolunteer(volunteerId) {
    const result = await exec(`
        SELECT id, label, created_at, expires_at, revoked_at, last_used_at
        FROM dbo.magic_login_tokens
        WHERE volunteer_id = @volunteerId
        ORDER BY created_at DESC;
    `, (req) => req.input('volunteerId', sql.Int, volunteerId));
    return result.recordset || [];
}

/**
 * List every magic login token across all volunteers, most recent
 * first, joined to volunteer name/email for display. Used by the
 * Oversight Tools "Magic Links" admin page.
 *
 * @returns {Promise<Array<{
 *   id:           number,
 *   label:        string|null,
 *   created_at:   Date,
 *   expires_at:   Date|null,
 *   revoked_at:   Date|null,
 *   last_used_at: Date|null,
 *   volunteer_id: number,
 *   firstName:    string,
 *   lastName:     string,
 *   email:        string|null,
 * }>>}
 */
export async function listAllMagicLoginTokens() {
    const result = await exec(`
        SELECT
            mlt.id, mlt.label, mlt.created_at, mlt.expires_at,
            mlt.revoked_at, mlt.last_used_at,
            v.id AS volunteer_id, v.firstName, v.lastName, v.email
        FROM dbo.magic_login_tokens mlt
        JOIN dbo.volunteer_in v ON v.id = mlt.volunteer_id
        ORDER BY mlt.created_at DESC;
    `);
    return result.recordset || [];
}

/**
 * People a magic link can be made for from the Magic Links page: members of
 * the current department who have finished registering. Pass a volunteer id
 * to check one person (the create route does, before making a link).
 *
 * Runs in the request's department scope (RLS shows only that department's
 * members).
 *
 * @param {number|null} [volunteerId]  Only this person, or everyone when omitted.
 * @returns {Promise<Array<{ id: number, firstName: string, lastName: string,
 *                           email: string|null, isConventionAdmin: boolean }>>}
 *          Sorted by last name, then first name.
 */
export async function getMagicLinkCandidates(volunteerId = null) {
    const result = await exec(`
        SELECT v.id, v.firstName, v.lastName, v.email,
               CAST(ISNULL(v.is_convention_admin, 0) AS INT) AS is_convention_admin
        FROM dbo.department_members m
        JOIN dbo.volunteer_in v ON v.id = m.volunteer_id
        WHERE m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
          AND v.registration_status = 'completed'
          AND (@volunteerId IS NULL OR v.id = @volunteerId)
        ORDER BY v.lastName, v.firstName, v.id;
    `, (req) => req.input('volunteerId', sql.Int, volunteerId));
    return (result.recordset || []).map((r) => ({
        id: r.id,
        firstName: r.firstName || '',
        lastName: r.lastName || '',
        email: r.email || null,
        isConventionAdmin: r.is_convention_admin === 1,
    }));
}

/**
 * Return the most recent published schedule for each convention day,
 * grouped for the /schedules volunteer-facing page.
 *
 * The sharepoint_url column stores the blob download URL since the
 * 2.74.0 publish pipeline change, making links auth-free for volunteers.
 *
 * @returns {Promise<Array<{
 *   convention_day_id: number,
 *   day_label:         string,
 *   convention_date:   string|null,
 *   published_at:      Date|null,
 *   filename:          string,
 *   download_url:      string|null,
 * }>>}
 */
export async function getPublishedSchedules() {
    const result = await exec(
        `SELECT
             sp.convention_day_id,
             cd.label                                       AS day_label,
             CONVERT(VARCHAR(10), cd.convention_date, 120) AS convention_date,
             sp.published_at,
             sp.filename,
             sp.sharepoint_url                             AS download_url
         FROM dbo.schedule_publishes sp
         INNER JOIN (
             SELECT convention_day_id, MAX(id) AS latest_id
             FROM   dbo.schedule_publishes
             GROUP BY convention_day_id
         ) latest ON latest.latest_id = sp.id
         JOIN dbo.convention_days cd ON cd.id = sp.convention_day_id
         WHERE sp.sharepoint_url IS NOT NULL
         ORDER BY cd.convention_date;`,
    );
    return result.recordset || [];
}

// ─────────────────────────────────────────────────────────────
// PUBLISHED FILES
// ─────────────────────────────────────────────────────────────

/**
 * Return all synced Maps resource files, ordered for grouping into tiles
 * by folder on the /maps page.
 *
 * @returns {Promise<Array<{
 *   id:             number,
 *   folder_name:    string,
 *   file_name:      string,
 *   blob_name:      string,
 *   description:    string|null,
 *   mime_type:      string|null,
 *   size:           number|null,
 *   source_item_id: string,
 *   scribble_url:   string|null,
 *   embed_url:      string|null,
 *   last_modified:  Date|null,
 * }>>}
 */
export async function getMapFiles() {
    const result = await exec(`
        SELECT id, folder_name, file_name, blob_name, description,
               mime_type, size, source_item_id, scribble_url, embed_url,
               last_modified
        FROM dbo.map_files
        ORDER BY folder_name, file_name;
    `);
    return result.recordset || [];
}

/**
 * Return the set of Graph drive item IDs currently tracked in map_files.
 * Used by lib/mapsSync.js to detect files that have been removed from
 * the source SharePoint folder since the last sync.
 *
 * @returns {Promise<string[]>}
 */
export async function getMapFileSourceIds() {
    const result = await exec(`SELECT source_item_id FROM dbo.map_files;`);
    return (result.recordset || []).map((r) => r.source_item_id);
}

/**
 * Insert or update a synced Maps resource file record, keyed by
 * source_item_id (the Graph drive item ID).
 *
 * @param {{
 *   sourceItemId: string,
 *   folderName:   string,
 *   fileName:     string,
 *   blobName:     string,
 *   description:  string|null,
 *   mimeType:     string|null,
 *   size:         number|null,
 *   scribbleUrl:  string|null,
 *   embedUrl:     string|null,
 *   lastModified: string|null,
 * }} data
 * @returns {Promise<void>}
 */
export async function upsertMapFile(data) {
    await exec(`
        MERGE dbo.map_files AS target
        USING (SELECT @sourceItemId AS source_item_id) AS src
            ON target.source_item_id = src.source_item_id
        WHEN MATCHED THEN
            UPDATE SET
                folder_name   = @folderName,
                file_name     = @fileName,
                blob_name     = @blobName,
                description   = @description,
                mime_type     = @mimeType,
                size          = @size,
                scribble_url  = @scribbleUrl,
                embed_url     = @embedUrl,
                last_modified = @lastModified,
                synced_at     = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN
            INSERT (folder_name, file_name, blob_name, description, mime_type,
                    size, source_item_id, scribble_url, embed_url, last_modified)
            VALUES (@folderName, @fileName, @blobName, @description, @mimeType,
                    @size, @sourceItemId, @scribbleUrl, @embedUrl, @lastModified);
    `, (req) => {
        req.input('sourceItemId', sql.NVarChar(255), data.sourceItemId);
        req.input('folderName', sql.NVarChar(255), data.folderName);
        req.input('fileName', sql.NVarChar(255), data.fileName);
        req.input('blobName', sql.NVarChar(500), data.blobName);
        req.input('description', sql.NVarChar(500), data.description || null);
        req.input('mimeType', sql.NVarChar(100), data.mimeType || null);
        req.input('size', sql.BigInt, data.size ?? null);
        req.input('scribbleUrl', sql.NVarChar(1000), data.scribbleUrl || null);
        req.input('embedUrl', sql.NVarChar(1000), data.embedUrl || null);
        req.input('lastModified', sql.DateTime2(0), data.lastModified || null);
    });
}

/**
 * Delete map_files rows whose source_item_id is NOT in the given list.
 * Called by lib/mapsSync.js after each sync pass so files removed from
 * SharePoint are removed locally too. Callers are responsible for
 * deleting the corresponding blobs first (see deleteMapFileBlob).
 *
 * @param {string[]} keepSourceItemIds - IDs currently present in SharePoint.
 * @returns {Promise<Array<{ source_item_id: string, blob_name: string }>>}
 *          The rows that were deleted, so callers can clean up their blobs.
 */
export async function deleteMapFilesNotInSourceIds(keepSourceItemIds) {
    if (!keepSourceItemIds || keepSourceItemIds.length === 0) {
        const all = await exec(`SELECT source_item_id, blob_name FROM dbo.map_files;`);
        await exec(`DELETE FROM dbo.map_files;`);
        return all.recordset || [];
    }

    // Pass the ID list as a JSON array and unpack it with OPENJSON rather
    // than a table-valued parameter -- TVPs require a CREATE TYPE ... AS
    // TABLE declared on the server first, which this codebase doesn't use
    // anywhere else. OPENJSON needs no server-side type and works directly
    // against a bound NVARCHAR(MAX) parameter.
    const keepIdsJson = JSON.stringify(keepSourceItemIds);

    const toDelete = await exec(`
        SELECT source_item_id, blob_name
        FROM dbo.map_files
        WHERE source_item_id NOT IN (
            SELECT [value] FROM OPENJSON(@keepIds)
        );
    `, (req) => {
        req.input('keepIds', sql.NVarChar(sql.MAX), keepIdsJson);
    });

    await exec(`
        DELETE FROM dbo.map_files
        WHERE source_item_id NOT IN (
            SELECT [value] FROM OPENJSON(@keepIds)
        );
    `, (req) => {
        req.input('keepIds', sql.NVarChar(sql.MAX), keepIdsJson);
    });

    return toDelete.recordset || [];
}

/**
 * Record a published artifact (e.g. a sign map PDF) in
 * dbo.published_files after upload to Blob / SharePoint.
 *
 * Called by lib/publishSignMap.js step 5. The table predates this
 * function (created from another working copy); the insert matches
 * the publishSignMap call shape and house snake_case conventions.
 *
 * @param {{
 *   fileType:      string,
 *   filename:      string,
 *   blobName:      string|null,
 *   sharePointUrl: string|null,
 *   publishedBy:   string|null,
 * }} data
 * @returns {Promise<number>} New row id.
 */
export async function insertPublishedFile(data) {
    const result = await exec(`
        INSERT INTO dbo.published_files
            (file_type, filename, blob_name, sharepoint_url, published_by)
        OUTPUT INSERTED.id
        VALUES
            (@fileType, @filename, @blobName, @sharePointUrl, @publishedBy);
    `, (req) => {
        req.input('fileType', sql.NVarChar(50), data.fileType);
        req.input('filename', sql.NVarChar(255), data.filename || null);
        req.input('blobName', sql.NVarChar(500), data.blobName || null);
        req.input('sharePointUrl', sql.NVarChar(1000), data.sharePointUrl || null);
        req.input('publishedBy', sql.NVarChar(255), data.publishedBy || null);
    });
    return result.recordset?.[0]?.id;
}

// ─────────────────────────────────────────────────────────────
// SHIFT ALERT SCHEDULES
// ─────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────
// CAMPAIGN MEETINGS — standalone meeting events (no crew shift)
// ─────────────────────────────────────────────────────────────

/**
 * Return all standalone campaign meetings for a year, ordered by date and time.
 *
 * @param {number} year
 * @returns {Promise<Array<{id:number, year:number, label:string,
 *   meeting_date:Date, start_time:string, end_time:string,
 *   description:string|null, created_at:Date}>>}
 */
export async function getCampaignMeetings(year) {
    const result = await exec(`
        SELECT id, year, label, meeting_date, start_time, end_time,
               description, created_at
        FROM dbo.campaign_meetings
        WHERE year = @year
        ORDER BY meeting_date, start_time;
    `, (req) => {
        req.input('year', sql.Int, year);
    });
    return result.recordset || [];
}

/**
 * Create a standalone campaign meeting.
 *
 * @param {{year:number, label:string, meeting_date:string,
 *   start_time:string, end_time:string,
 *   description?:string|null}} data
 * @returns {Promise<number>} New meeting id.
 */
export async function createCampaignMeeting(data) {
    const result = await exec(`
        INSERT INTO dbo.campaign_meetings
            (year, label, meeting_date, start_time, end_time, description)
        OUTPUT INSERTED.id
        VALUES (@year, @label, @meetingDate, @startTime, @endTime, @description);
    `, (req) => {
        req.input('year', sql.Int, data.year);
        req.input('label', sql.NVarChar(100), data.label.trim());
        req.input('meetingDate', sql.Date, data.meeting_date);
        req.input('startTime', sql.NVarChar(8), data.start_time);
        req.input('endTime', sql.NVarChar(8), data.end_time);
        req.input('description', sql.NVarChar(500), data.description?.trim() || null);
    });
    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error('INSERT campaign_meetings did not return id.');
    return id;
}

/**
 * Update a standalone campaign meeting.
 *
 * @param {number} id
 * @param {{label:string, meeting_date:string, start_time:string,
 *   end_time:string, description?:string|null}} data
 * @returns {Promise<boolean>}
 */
export async function updateCampaignMeeting(id, data) {
    const result = await exec(`
        UPDATE dbo.campaign_meetings
        SET label        = @label,
            meeting_date = @meetingDate,
            start_time   = @startTime,
            end_time     = @endTime,
            description  = @description
        WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, id);
        req.input('label', sql.NVarChar(100), data.label.trim());
        req.input('meetingDate', sql.Date, data.meeting_date);
        req.input('startTime', sql.NVarChar(8), data.start_time);
        req.input('endTime', sql.NVarChar(8), data.end_time);
        req.input('description', sql.NVarChar(500), data.description?.trim() || null);
    });
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Delete a standalone campaign meeting.
 *
 * @param {number} id
 * @returns {Promise<boolean>}
 */
export async function deleteCampaignMeeting(id) {
    const result = await exec(`
        DELETE FROM dbo.campaign_meetings WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, id);
    });
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Return all shift alert schedules for a given year.
 * @param {number} year
 * @returns {Promise<Array>}
 */
export async function getAlertSchedules(year) {
    const result = await exec(`
        SELECT id, year, name, fire_date, fire_time_local, fire_time_utc,
               alert_category, departments, include_null_dept,
               message_override, active, created_by, created_at
        FROM dbo.shift_alert_schedules
        WHERE year = @year
        ORDER BY fire_date, fire_time_local;
    `, (req) => {
        req.input('year', sql.Int, year);
    });
    return result.recordset || [];
}

/**
 * Return a single shift alert schedule by id.
 * @param {number} id
 * @returns {Promise<object|null>}
 */
export async function getAlertSchedule(id) {
    const result = await exec(`
        SELECT id, year, name, fire_date, fire_time_local, fire_time_utc,
               alert_category, departments, include_null_dept,
               message_override, active, created_by, created_at
        FROM dbo.shift_alert_schedules
        WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, id);
    });
    return result.recordset?.[0] || null;
}

/**
 * Create a new shift alert schedule.
 *
 * The fire time is a convention clock time ("HH:MM:SS") on fire_date.
 * fire_time_utc is the old column (pre-3.0); it is left NULL now and goes
 * away once 3.0 has shipped.
 *
 * @param {{
 *   year:              number,
 *   name:              string,
 *   fire_date?:        string|null,
 *   fire_time_local?:  string|null,
 *   alert_category:    'next_day'|'same_day'|'all_upcoming'|'t15min',
 *   departments?:      string|null,
 *   include_null_dept: boolean,
 *   message_override?: string|null,
 *   created_by?:       string|null,
 * }} data
 * @returns {Promise<number>}
 */
export async function createAlertSchedule(data) {
    const result = await exec(`
        INSERT INTO dbo.shift_alert_schedules
            (year, name, fire_date, fire_time_local, fire_time_utc, alert_category,
             departments, include_null_dept, message_override, created_by)
        OUTPUT INSERTED.id
        VALUES
            (@year, @name, @fireDate, @fireTimeLocal, NULL, @alertCategory,
             @departments, @includeNullDept, @messageOverride, @createdBy);
    `, (req) => {
        req.input('year', sql.Int, data.year);
        req.input('name', sql.NVarChar(100), data.name.trim());
        req.input('fireDate', sql.Date, data.fire_date || null);
        req.input('fireTimeLocal', sql.NVarChar(20), data.fire_time_local || null);
        req.input('alertCategory', sql.NVarChar(20), data.alert_category);
        req.input('departments', sql.NVarChar(500), data.departments || null);
        req.input('includeNullDept', sql.Bit, data.include_null_dept ? 1 : 0);
        req.input('messageOverride', sql.NVarChar(sql.MAX), data.message_override || null);
        req.input('createdBy', sql.NVarChar(100), data.created_by || null);
    });
    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error('INSERT shift_alert_schedules did not return id.');
    return id;
}

/**
 * Update an existing shift alert schedule.
 *
 * If fire_date is changing, this schedule's shift_alert_log is cleared
 * as a side effect so the corrected date fires cleanly -- otherwise
 * stale "sent" rows from the old (wrong) date silently suppress the
 * corrected run. See CHANGELOG.md for the 2026-07-03 incident (schedule
 * 8 firing 2026-06-30 instead of its intended date) that motivated this.
 *
 * The fire time is a convention clock time on fire_date; saving clears the
 * old fire_time_utc (see createAlertSchedule).
 *
 * @param {number} id
 * @param {{
 *   name:              string,
 *   fire_date?:        string|null,
 *   fire_time_local?:  string|null,
 *   alert_category:    string,
 *   departments?:      string|null,
 *   include_null_dept: boolean,
 *   message_override?: string|null,
 *   active:            boolean,
 * }} data
 * @returns {Promise<boolean>}
 */
export async function updateAlertSchedule(id, data) {
    // Fetch the current fire_date before overwriting it, to detect
    // whether it's changing (see file-level note above).
    const current = await exec(
        `SELECT fire_date FROM dbo.shift_alert_schedules WHERE id = @id;`,
        (req) => { req.input('id', sql.Int, id); }
    );
    const oldFireDate = current.recordset?.[0]?.fire_date ?? null;
    const newFireDate = data.fire_date || null;
    const fireDateChanged =
        (oldFireDate == null) !== (newFireDate == null) ||
        (oldFireDate != null && newFireDate != null &&
            new Date(oldFireDate).toISOString().slice(0, 10) !==
            new Date(newFireDate).toISOString().slice(0, 10));

    const result = await exec(`
        UPDATE dbo.shift_alert_schedules
        SET name              = @name,
            fire_date         = @fireDate,
            fire_time_local   = @fireTimeLocal,
            fire_time_utc     = NULL,
            alert_category    = @alertCategory,
            departments       = @departments,
            include_null_dept = @includeNullDept,
            message_override  = @messageOverride,
            active            = @active
        WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, id);
        req.input('name', sql.NVarChar(100), data.name.trim());
        req.input('fireDate', sql.Date, data.fire_date || null);
        req.input('fireTimeLocal', sql.NVarChar(20), data.fire_time_local || null);
        req.input('alertCategory', sql.NVarChar(20), data.alert_category);
        req.input('departments', sql.NVarChar(500), data.departments || null);
        req.input('includeNullDept', sql.Bit, data.include_null_dept ? 1 : 0);
        req.input('messageOverride', sql.NVarChar(sql.MAX), data.message_override || null);
        req.input('active', sql.Bit, data.active ? 1 : 0);
    });
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;

    if (affected > 0 && fireDateChanged) {
        await exec(
            `DELETE FROM dbo.shift_alert_log WHERE schedule_id = @id;`,
            (req) => { req.input('id', sql.Int, id); }
        );
    }

    return affected > 0;
}

/**
 * Soft-delete (deactivate) a shift alert schedule.
 * @param {number} id
 * @returns {Promise<boolean>}
 */
export async function deleteAlertSchedule(id) {
    const result = await exec(`
        UPDATE dbo.shift_alert_schedules SET active = 0 WHERE id = @id;
    `, (req) => req.input('id', sql.Int, id));
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Permanently delete a shift alert schedule and its log rows.
 * Only call on inactive schedules — the route should enforce this.
 *
 * @param {number} id
 * @returns {Promise<boolean>}
 */
export async function hardDeleteAlertSchedule(id) {
    await exec(`
        DELETE FROM dbo.shift_alert_log WHERE schedule_id = @id;
    `, (req) => req.input('id', sql.Int, id));
    const result = await exec(`
        DELETE FROM dbo.shift_alert_schedules WHERE id = @id;
    `, (req) => req.input('id', sql.Int, id));
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

// ─────────────────────────────────────────────────────────────
// SHIFT ALERT — SEND RESOLUTION
// ─────────────────────────────────────────────────────────────

/**
 * Resolve the full set of volunteer+shift pairs eligible for a burst alert.
 *
 * Applies:
 *  - Category date filter (next_day / same_day / all_upcoming relative to fire_date)
 *  - Department filter (JSON array or null for all; include_null_dept flag)
 *  - Volunteer eligibility (opted in, sms capable, has phone)
 *  - Dupe guard (skips pairs already successfully sent for this schedule_id)
 *
 * @param {{
 *   scheduleId:       number,
 *   alertCategory:    'next_day'|'same_day'|'all_upcoming',
 *   fireDate:         string,   ISO date string (Eastern local date) e.g. "2026-08-07"
 *   departments:      string|null,
 *   includeNullDept:  boolean,
 *   year:             number,
 * }} params
 * @returns {Promise<Array<{
 *   shift_id:number, sms_code:string, shift_label:string,
 *   start_time:string, end_time:string, department:string|null,
 *   convention_date:Date, day_label:string, event_type_name:string,
 *   volunteer_id:number, firstName:string, lastName:string, phone:string,
 *   role_name:string|null, role_short:string|null, role_tier:string|null,
 *   member_roles:number|null, duty:string|null
 * }>>}  Role fields (3.4.0) are the volunteer's highest seat on the shift.
 */
export async function getShiftsForAlertBurst(params) {
    const { scheduleId, alertCategory, fireDate, departments, includeNullDept, year } = params;
    const result = await exec(
        `
        SELECT DISTINCT
            sh.id              AS shift_id,
            sh.sms_code,
            sh.label           AS shift_label,
            sh.start_time,
            sh.end_time,
            sc.dept_key AS department,
            cd.convention_date,
            cd.label           AS day_label,
            sc.name            AS event_type_name,
            vi.id              AS volunteer_id,
            vi.firstName,
            vi.lastName,
            vi.phone,
            top_seat.role_name,
            top_seat.role_short,
            top_seat.role_tier,
            top_seat.member_roles,
            top_seat.duty
        FROM dbo.shifts sh
        JOIN dbo.sessions               sess ON sess.id  = sh.session_id
        JOIN dbo.convention_days        cd   ON cd.id    = sess.convention_day_id
        LEFT JOIN dbo.scheduler_categories sc ON sc.id   = sh.category_id
        JOIN dbo.schedule_assignments   sa   ON sa.shift_id = sh.id
        JOIN dbo.shift_slot_assignments ssa  ON ssa.schedule_assignment_id = sa.id
        JOIN dbo.volunteer_in           vi   ON vi.id    = ssa.volunteer_id
        -- The volunteer's highest seat on the shift (3.4.0), so DISTINCT
        -- still gives one row per volunteer and shift
        OUTER APPLY (
            SELECT TOP 1 ${seatRoleSelectSql('ts', 'tsa', 'tcr')}
            FROM dbo.shift_slot_assignments ts
            JOIN dbo.schedule_assignments tsa ON tsa.id = ts.schedule_assignment_id
            LEFT JOIN dbo.crew_roles tcr      ON tcr.id = ts.role_id
            WHERE tsa.shift_id = sh.id AND ts.volunteer_id = vi.id
            ORDER BY ${roleTierRankSql('tcr')},
                     tcr.sort_order
        ) top_seat
        WHERE vi.sms_shift_alerts_opt_in = 1
          AND vi.sms_opted_in            = 1
          AND vi.smsCapable              = 1
          AND vi.phone                   IS NOT NULL
          AND sh.sms_code                IS NOT NULL
          AND sh.is_meeting              = 0
          AND cd.year                    = @year
          AND (
              (@category = 'next_day'     AND cd.convention_date = DATEADD(DAY, 1, @fireDate))
           OR (@category = 'same_day'     AND cd.convention_date = @fireDate)
           OR (@category = 'all_upcoming' AND cd.convention_date >= @fireDate)
          )
          AND (
              @departments IS NULL
           OR (sh.category_id IS NULL AND @includeNullDept = 1)
           OR EXISTS (
                  SELECT 1 FROM OPENJSON(@departments) j WHERE j.[value] = sc.dept_key
              )
          )
          AND NOT EXISTS (
              SELECT 1 FROM dbo.shift_alert_log sal
              WHERE sal.schedule_id  = @scheduleId
                AND sal.shift_id     = sh.id
                AND sal.volunteer_id = vi.id
                AND sal.status       = 'sent'
          )
        ORDER BY cd.convention_date, sh.start_time, vi.lastName, vi.firstName;
    `,
        (req) => {
            req.input("year", sql.Int, year);
            req.input("scheduleId", sql.Int, scheduleId);
            req.input("category", sql.NVarChar(20), alertCategory);
            req.input("fireDate", sql.Date, fireDate);
            req.input("departments", sql.NVarChar(500), departments || null);
            req.input("includeNullDept", sql.Bit, includeNullDept ? 1 : 0);
        },
    );
    return result.recordset || [];
}

/**
 * SQL for an OUTER APPLY that finds the neighbouring schedule assignment of
 * `sa` (3.10.0): the same location on the same crew and convention day, in
 * the shift that ends exactly when `sh` starts ('prev') or starts exactly
 * when it ends ('next'). Meetings never count. Exposes
 * `<alias>.<direction>_sa_id` (NULL when there is none).
 *
 * Needs `sh` (shifts), `sess` (sessions) and `sa` (schedule_assignments) in
 * the outer query.
 *
 * @param {'prev'|'next'} direction
 * @param {string} alias
 * @returns {string}
 */
function neighbourAssignmentApplySql(direction, alias) {
    const match = direction === 'prev'
        ? 'CONVERT(TIME, nsh.end_time) = CONVERT(TIME, sh.start_time)'
        : 'CONVERT(TIME, nsh.start_time) = CONVERT(TIME, sh.end_time)';
    return `OUTER APPLY (
            SELECT TOP 1 nsa.id AS ${direction}_sa_id
            FROM dbo.shifts nsh
            JOIN dbo.sessions nse ON nse.id = nsh.session_id
            JOIN dbo.schedule_assignments nsa ON nsa.shift_id = nsh.id
                                             AND nsa.location_task_id = sa.location_task_id
            WHERE nse.convention_day_id = sess.convention_day_id
              AND nsh.category_id = sh.category_id
              AND nsh.is_meeting = 0
              AND nsh.id <> sh.id
              AND ${match}
            ORDER BY nsh.id
        ) ${alias}`;
}

/**
 * SQL for a neighbour's phone as others may see it (3.11.0): the phone when
 * the person shares it with their neighbours or holds a lead / assistant
 * seat (the location's contacts), else NULL.
 *
 * @param {string} v  Alias of dbo.volunteer_in
 * @param {string} r  Alias of dbo.crew_roles (the seat's role; may be NULL)
 * @returns {string}
 */
function sharedPhoneSql(v, r) {
    return `(CASE WHEN ${v}.share_phone_with_neighbours = 1 OR ${r}.tier IN ('lead', 'assistant')
                  THEN ${v}.phone END)`;
}

/**
 * SQL for the people seated in one schedule assignment other than one
 * volunteer (3.10.0): "First Last (phone)", "; "-joined, leads first, or
 * NULL when there is nobody. 3.11.0: the phone only for people who share it
 * (volunteer_in.share_phone_with_neighbours) or sit in a lead / assistant
 * seat.
 *
 * @param {string} saIdExpr        Expression giving the schedule_assignments id
 * @param {string} volunteerIdExpr Expression giving the volunteer to leave out
 * @returns {string}
 */
function neighbourPeopleSql(saIdExpr, volunteerIdExpr) {
    return `(SELECT STRING_AGG(CAST(nv.firstName + N' ' + nv.lastName
                        + COALESCE(N' (' + ${sharedPhoneSql('nv', 'nr')} + N')', N'') AS NVARCHAR(MAX)), N'; ')
                    WITHIN GROUP (ORDER BY ${roleTierRankSql('nr')}, nv.lastName, nv.firstName)
             FROM dbo.shift_slot_assignments ns
             JOIN dbo.volunteer_in nv ON nv.id = ns.volunteer_id
             LEFT JOIN dbo.crew_roles nr ON nr.id = ns.role_id
             WHERE ns.schedule_assignment_id = ${saIdExpr}
               AND ns.volunteer_id <> ${volunteerIdExpr})`;
}

/**
 * Return all volunteer+shift pairs eligible for a T-15 alert.
 *
 * Returns today's and tomorrow's shifts not yet t15-alerted.
 * The caller (alertScheduler.js) applies the ±1 minute window check
 * in Eastern time to find which rows to actually send now.
 *
 * @param {number} year  Current convention year.
 * @param {string} today ISO date string for today in Eastern time e.g. "2026-08-08"
 * @returns {Promise<Array<{
 *   shift_id:number, sms_code:string, shift_label:string,
 *   start_time:string, end_time:string, department:string|null,
 *   convention_date:Date, day_label:string, event_type_name:string,
 *   volunteer_id:number, firstName:string, lastName:string, phone:string,
 *   role_name:string|null, role_short:string|null, role_tier:string,
 *   member_roles:number, duty:string|null, leads_text:string|null,
 *   category_id:number|null, location_name:string|null,
 *   sms_meetup:boolean|null, sms_neighbour_contacts:boolean|null,
 *   has_prev:number, before_text:string|null
 * }>>}  One row per seat. leads_text (3.4.0) lists the location's
 *       lead-tier people other than the volunteer, "Role: Name (phone)",
 *       "; "-joined. 3.10.0: the crew's reminder settings, the location's
 *       name, and the previous shift at the same location on the same
 *       crew and day (it ends exactly when this one starts): has_prev 1
 *       when there is one, before_text its people other than the
 *       volunteer, "Name (phone)", "; "-joined.
 */
export async function getT15CandidateShifts(year, today) {
    const result = await exec(
        `
        SELECT DISTINCT
            sh.id              AS shift_id,
            sh.sms_code,
            sh.label           AS shift_label,
            sh.start_time,
            sh.end_time,
            sc.dept_key AS department,
            cd.convention_date,
            cd.label           AS day_label,
            sc.name            AS event_type_name,
            vi.id              AS volunteer_id,
            vi.firstName,
            vi.lastName,
            vi.phone,
            rp.description     AS rv_description,
            rp.address         AS rv_address,
            rp.floor_number    AS rv_floor,
            rp.photo_blob_name AS rv_photo,
            lt.name            AS rv_location_name,
            sa.id              AS rv_sa_id,
            ${seatRoleSelectSql('ssa', 'sa', 'cr')},
            (SELECT STRING_AGG(CAST(lr.name + N': ' + lv.firstName + N' ' + lv.lastName
                        + COALESCE(N' (' + lv.phone + N')', N'') AS NVARCHAR(MAX)), N'; ')
                    WITHIN GROUP (ORDER BY lr.sort_order, lv.lastName)
             FROM dbo.shift_slot_assignments ls
             JOIN dbo.crew_roles   lr ON lr.id = ls.role_id AND lr.tier = 'lead'
             JOIN dbo.volunteer_in lv ON lv.id = ls.volunteer_id
             WHERE ls.schedule_assignment_id = sa.id
               AND ls.volunteer_id <> vi.id) AS leads_text,
            sh.category_id,
            lt.name            AS location_name,
            sc.sms_meetup,
            sc.sms_neighbour_contacts,
            CASE WHEN px.prev_sa_id IS NULL THEN 0 ELSE 1 END AS has_prev,
            ${neighbourPeopleSql('px.prev_sa_id', 'vi.id')} AS before_text
        FROM dbo.shifts sh
        JOIN dbo.sessions               sess ON sess.id  = sh.session_id
        JOIN dbo.convention_days        cd   ON cd.id    = sess.convention_day_id
        LEFT JOIN dbo.scheduler_categories   sc  ON sc.id    = sh.category_id
        JOIN dbo.schedule_assignments        sa  ON sa.shift_id = sh.id
        JOIN dbo.shift_slot_assignments      ssa ON ssa.schedule_assignment_id = sa.id
        JOIN dbo.volunteer_in                vi  ON vi.id    = ssa.volunteer_id
        LEFT JOIN dbo.shift_rendezvous_points rp ON rp.schedule_assignment_id = sa.id
        LEFT JOIN dbo.locations_tasks         lt ON lt.id = sa.location_task_id
        LEFT JOIN dbo.crew_roles              cr ON cr.id = ssa.role_id
        ${neighbourAssignmentApplySql('prev', 'px')}
        WHERE vi.sms_shift_alerts_opt_in = 1
          AND vi.sms_opted_in            = 1
          AND vi.smsCapable              = 1
          AND vi.phone                   IS NOT NULL
          AND sh.sms_code                IS NOT NULL
          AND sh.is_meeting              = 0
          AND cd.year                    = @year
          AND cd.convention_date BETWEEN @today AND DATEADD(DAY, 1, @today)
          AND NOT EXISTS (
              SELECT 1 FROM dbo.shift_alert_log sal
              WHERE sal.schedule_id    IS NULL
                AND sal.shift_id       = sh.id
                AND sal.volunteer_id   = vi.id
                AND sal.alert_category = 't15min'
                AND sal.status         = 'sent'
          )
        ORDER BY cd.convention_date, sh.start_time;
    `,
        (req) => {
            req.input("year", sql.Int, year);
            req.input("today", sql.Date, today);
        },
    );
    return result.recordset || [];
}

/**
 * Return volunteer+shift pairs eligible for T-15 meeting alerts.
 *
 * For each meeting shift (is_meeting = 1) starting within the query window,
 * returns all volunteers who:
 *   - have any crew assignment on that convention day, AND
 *   - do NOT have a crew shift whose window overlaps the meeting window
 *     (those volunteers are "scheduled elsewhere" and get crew alerts instead).
 *
 * The returned row shape matches getT15CandidateShifts so sendRows handles
 * both identically. event_type_name is hard-coded to 'Meeting'.
 *
 * @param {number} year  Current convention year.
 * @param {string} today ISO date string for today in Eastern time e.g. "2026-08-08"
 * @returns {Promise<Array>}
 */
export async function getMeetingT15Candidates(year, today) {
    const result = await exec(`
        SELECT DISTINCT
            sh.id               AS shift_id,
            sh.sms_code,
            sh.label            AS shift_label,
            sh.start_time,
            sh.end_time,
            NULL                AS department,
            cd.convention_date,
            cd.label            AS day_label,
            'Meeting'           AS event_type_name,
            vi.id               AS volunteer_id,
            vi.firstName,
            vi.lastName,
            vi.phone,
            NULL                AS rv_description,
            NULL                AS rv_address,
            NULL                AS rv_floor,
            NULL                AS rv_photo,
            NULL                AS rv_location_name,
            NULL                AS rv_sa_id
        FROM dbo.shifts sh
        JOIN dbo.sessions               sess  ON sess.id  = sh.session_id
        JOIN dbo.convention_days        cd    ON cd.id    = sess.convention_day_id
        -- Enumerate all crew volunteers on the same day
        JOIN dbo.sessions               sess2 ON sess2.convention_day_id = cd.id
        JOIN dbo.shifts                 sh2   ON sh2.session_id = sess2.id
                                             AND sh2.is_meeting = 0
        JOIN dbo.schedule_assignments   sa    ON sa.shift_id = sh2.id
        JOIN dbo.shift_slot_assignments ssa   ON ssa.schedule_assignment_id = sa.id
        JOIN dbo.volunteer_in           vi    ON vi.id = ssa.volunteer_id
        WHERE sh.is_meeting              = 1
          AND sh.sms_code                IS NOT NULL
          AND cd.year                    = @year
          AND cd.convention_date BETWEEN @today AND DATEADD(DAY, 1, @today)
          AND vi.sms_shift_alerts_opt_in = 1
          AND vi.sms_opted_in            = 1
          AND vi.smsCapable              = 1
          AND vi.phone                   IS NOT NULL
          -- Exclude volunteers whose crew shift overlaps the meeting window
          AND NOT EXISTS (
              SELECT 1
              FROM dbo.schedule_assignments   sa3
              JOIN dbo.shift_slot_assignments ssa3 ON ssa3.schedule_assignment_id = sa3.id
              JOIN dbo.shifts                 sh3  ON sh3.id  = sa3.shift_id
              JOIN dbo.sessions               se3  ON se3.id  = sh3.session_id
              WHERE ssa3.volunteer_id            = vi.id
                AND se3.convention_day_id        = cd.id
                AND sh3.is_meeting               = 0
                AND CONVERT(TIME, sh3.start_time) < CONVERT(TIME, sh.end_time)
                AND CONVERT(TIME, sh3.end_time)   > CONVERT(TIME, sh.start_time)
          )
          -- Dedup guard — skip if already sent T-15 for this meeting+volunteer
          AND NOT EXISTS (
              SELECT 1 FROM dbo.shift_alert_log sal
              WHERE sal.schedule_id    IS NULL
                AND sal.shift_id       = sh.id
                AND sal.volunteer_id   = vi.id
                AND sal.alert_category = 't15min'
                AND sal.status         = 'sent'
          )
        ORDER BY cd.convention_date, sh.start_time;
    `, (req) => {
        req.input('year', sql.Int, year);
        req.input('today', sql.Date, today);
    });
    return result.recordset || [];
}

/**
 * Return all volunteer+shift pairs eligible for an end-of-shift text
 * (3.10.0): today's and tomorrow's crew shifts on crews with end-of-shift
 * reminders on, not yet sent ('shift_end' in shift_alert_log). The caller
 * (alertScheduler.js) works out which are due from end_time and
 * end_reminder_minutes, and leaves out rows with stays_on.
 *
 * The next shift is the one at the same location on the same crew and day
 * that starts exactly when this one ends (neighbourAssignmentApplySql).
 *
 * @param {number} year  Current convention year.
 * @param {string} today Convention-today, "YYYY-MM-DD"
 * @returns {Promise<Array<{
 *   shift_id:number, shift_label:string, start_time:string, end_time:string,
 *   convention_date:Date, event_type_name:string|null, category_id:number,
 *   volunteer_id:number, firstName:string, lastName:string, phone:string,
 *   location_name:string|null, end_reminder_minutes:number,
 *   sms_meetup:boolean, sms_neighbour_contacts:boolean,
 *   role_name:string|null, role_short:string|null, role_tier:string,
 *   member_roles:number, duty:string|null,
 *   has_next:number, stays_on:number, after_text:string|null,
 *   next_rv_location_name:string|null, next_rv_description:string|null,
 *   next_rv_floor:string|null, next_rv_address:string|null,
 *   next_rv_photo:string|null, next_rv_sa_id:number|null
 * }>>}  One row per seat.
 */
export async function getShiftEndCandidates(year, today) {
    const result = await exec(
        `
        SELECT DISTINCT
            sh.id              AS shift_id,
            sh.label           AS shift_label,
            sh.start_time,
            sh.end_time,
            cd.convention_date,
            sc.name            AS event_type_name,
            sh.category_id,
            vi.id              AS volunteer_id,
            vi.firstName,
            vi.lastName,
            vi.phone,
            lt.name            AS location_name,
            sc.end_reminder_minutes,
            sc.sms_meetup,
            sc.sms_neighbour_contacts,
            ${seatRoleSelectSql('ssa', 'sa', 'cr')},
            CASE WHEN nx.next_sa_id IS NULL THEN 0 ELSE 1 END AS has_next,
            CASE WHEN EXISTS (SELECT 1 FROM dbo.shift_slot_assignments so
                              WHERE so.schedule_assignment_id = nx.next_sa_id
                                AND so.volunteer_id = vi.id) THEN 1 ELSE 0 END AS stays_on,
            ${neighbourPeopleSql('nx.next_sa_id', 'vi.id')} AS after_text,
            nlt.name           AS next_rv_location_name,
            nrp.description    AS next_rv_description,
            nrp.floor_number   AS next_rv_floor,
            nrp.address        AS next_rv_address,
            nrp.photo_blob_name AS next_rv_photo,
            nrp.schedule_assignment_id AS next_rv_sa_id
        FROM dbo.shifts sh
        JOIN dbo.sessions                    sess ON sess.id = sh.session_id
        JOIN dbo.convention_days             cd   ON cd.id   = sess.convention_day_id
        JOIN dbo.scheduler_categories        sc   ON sc.id   = sh.category_id
        JOIN dbo.schedule_assignments        sa   ON sa.shift_id = sh.id
        JOIN dbo.shift_slot_assignments      ssa  ON ssa.schedule_assignment_id = sa.id
        JOIN dbo.volunteer_in                vi   ON vi.id   = ssa.volunteer_id
        LEFT JOIN dbo.locations_tasks        lt   ON lt.id   = sa.location_task_id
        LEFT JOIN dbo.crew_roles             cr   ON cr.id   = ssa.role_id
        ${neighbourAssignmentApplySql('next', 'nx')}
        LEFT JOIN dbo.shift_rendezvous_points nrp ON nrp.schedule_assignment_id = nx.next_sa_id
        LEFT JOIN dbo.schedule_assignments   nsa2 ON nsa2.id = nx.next_sa_id
        LEFT JOIN dbo.locations_tasks        nlt  ON nlt.id  = nsa2.location_task_id
        WHERE sc.end_reminder_on             = 1
          AND vi.sms_shift_alerts_opt_in     = 1
          AND vi.sms_opted_in                = 1
          AND vi.smsCapable                  = 1
          AND vi.phone                       IS NOT NULL
          AND sh.is_meeting                  = 0
          AND sh.end_time                    IS NOT NULL
          AND cd.year                        = @year
          AND cd.convention_date BETWEEN @today AND DATEADD(DAY, 1, @today)
          AND NOT EXISTS (
              SELECT 1 FROM dbo.shift_alert_log sal
              WHERE sal.schedule_id    IS NULL
                AND sal.shift_id       = sh.id
                AND sal.volunteer_id   = vi.id
                AND sal.alert_category = 'shift_end'
                AND sal.status         = 'sent'
          )
        ORDER BY cd.convention_date, sh.end_time;
    `,
        (req) => {
            req.input("year", sql.Int, year);
            req.input("today", sql.Date, today);
        },
    );
    return result.recordset || [];
}

// ─────────────────────────────────────────────────────────────
// CUSTOM MESSAGES (3.10.0, TODO #29 — lib/customMessages.js)
// ─────────────────────────────────────────────────────────────

/**
 * The current department's customized messages (row-level security scopes
 * the table): its own wording (category_id NULL) and every crew's.
 *
 * @returns {Promise<Array<{ id: number, category_id: number|null,
 *   template_key: string, body: string, updated_by: number|null,
 *   updated_by_name: string|null, updated_at: Date }>>}
 */
export async function getCustomMessages() {
    const result = await exec(
        `SELECT mt.id, mt.category_id, mt.template_key, mt.body, mt.updated_by,
                NULLIF(LTRIM(RTRIM(CONCAT(v.firstName, N' ', v.lastName))), N'') AS updated_by_name,
                mt.updated_at
         FROM dbo.custom_messages mt
         LEFT JOIN dbo.volunteer_in v ON v.id = mt.updated_by
         ORDER BY mt.template_key, mt.category_id;`,
    );
    return result.recordset || [];
}

/**
 * Save the current department's wording of a message, or a crew's
 * (categoryId). Replaces any wording saved before. The caller checks the
 * key, the body's length and the person's rights.
 *
 * @param {{ categoryId: number|null, key: string, body: string,
 *           updatedBy: number|null }} data
 * @returns {Promise<void>}
 */
export async function saveCustomMessage(data) {
    await exec(
        `UPDATE dbo.custom_messages
         SET    body = @body, updated_by = @updatedBy, updated_at = SYSUTCDATETIME()
         WHERE  template_key = @key
           AND  ((@categoryId IS NULL AND category_id IS NULL) OR category_id = @categoryId);
         IF @@ROWCOUNT = 0
             INSERT INTO dbo.custom_messages (category_id, template_key, body, updated_by)
             VALUES (@categoryId, @key, @body, @updatedBy);`,
        (req) => {
            req.input('categoryId', sql.Int, data.categoryId ?? null);
            req.input('key', sql.NVarChar(60), data.key);
            req.input('body', sql.NVarChar(1600), data.body);
            req.input('updatedBy', sql.Int, data.updatedBy ?? null);
        },
    );
}

/**
 * Clear the current department's wording of a message, or a crew's
 * (categoryId), so the next level's wording applies again.
 *
 * @param {{ categoryId: number|null, key: string }} data
 * @returns {Promise<boolean>} false when there was nothing to clear
 */
export async function clearCustomMessage(data) {
    const result = await exec(
        `DELETE FROM dbo.custom_messages
         WHERE  template_key = @key
           AND  ((@categoryId IS NULL AND category_id IS NULL) OR category_id = @categoryId);`,
        (req) => {
            req.input('categoryId', sql.Int, data.categoryId ?? null);
            req.input('key', sql.NVarChar(60), data.key);
        },
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((n, x) => n + x, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * The crews a person owns in a department (3.10.0, for
 * crews_own.messages.manage): every crew when they hold one of the
 * department's admin positions (positions.is_department_admin), else the
 * crews on whose shifts they hold a lead-tier seat in `year`.
 *
 * @param {number} volunteerId
 * @param {number} departmentId
 * @param {number} year  Active convention year
 * @returns {Promise<number[]>} scheduler_categories ids
 */
export async function getOwnedCrewIds(volunteerId, departmentId, year) {
    const result = await exec(
        `IF EXISTS (SELECT 1
                    FROM dbo.member_positions mp
                    JOIN dbo.positions p ON p.id = mp.position_id
                                        AND p.active = 1 AND p.is_department_admin = 1
                    WHERE mp.volunteer_id = @vol AND mp.department_id = @dept)
             SELECT sc.id AS category_id FROM dbo.scheduler_categories sc
             WHERE sc.department_id = @dept;
         ELSE
             SELECT DISTINCT sh.category_id
             FROM dbo.shift_slot_assignments ssa
             JOIN dbo.crew_roles cr           ON cr.id = ssa.role_id AND cr.tier = 'lead'
             JOIN dbo.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
             JOIN dbo.shifts sh               ON sh.id = sa.shift_id
             JOIN dbo.sessions sess           ON sess.id = sh.session_id
             JOIN dbo.convention_days cd      ON cd.id = sess.convention_day_id
             WHERE ssa.volunteer_id = @vol
               AND cd.year = @year
               AND sh.category_id IS NOT NULL;`,
        (req) => {
            req.input('vol', sql.Int, volunteerId);
            req.input('dept', sql.Int, departmentId);
            req.input('year', sql.Int, year);
        },
    );
    return (result.recordset || []).map((r) => r.category_id).filter((n) => Number.isInteger(n));
}

// ─────────────────────────────────────────────────────────────
// SHIFT ALERT — LOGGING
// ─────────────────────────────────────────────────────────────

/**
 * Bulk-insert shift alert log rows after a send attempt.
 *
 * @param {Array<{
 *   schedule_id?:    number|null,
 *   shift_id:        number,
 *   volunteer_id:    number,
 *   alert_category:  string,
 *   phone:           string,
 *   twilio_sid?:     string|null,
 *   status:          'sent'|'failed',
 *   error_msg?:      string|null,
 * }>} rows
 * @returns {Promise<void>}
 */
export async function logShiftAlerts(rows) {
    if (!rows.length) return;
    for (const row of rows) {
        await exec(`
            INSERT INTO dbo.shift_alert_log
                (schedule_id, shift_id, volunteer_id, alert_category,
                 phone, twilio_sid, status, error_msg)
            VALUES
                (@scheduleId, @shiftId, @volunteerId, @alertCategory,
                 @phone, @twilioSid, @status, @errorMsg);
        `, (req) => {
            req.input('scheduleId', sql.Int, row.schedule_id || null);
            req.input('shiftId', sql.Int, row.shift_id);
            req.input('volunteerId', sql.Int, row.volunteer_id);
            req.input('alertCategory', sql.NVarChar(20), row.alert_category);
            req.input('phone', sql.NVarChar(20), row.phone);
            req.input('twilioSid', sql.NVarChar(50), row.twilio_sid || null);
            req.input('status', sql.NVarChar(10), row.status);
            req.input('errorMsg', sql.NVarChar(500), row.error_msg || null);
        });
    }
}

/**
 * Return the shift alert log, optionally filtered.
 *
 * Each row carries the text's delivery state from dbo.message_deliveries
 * (matched by Twilio SID): delivery_status, delivery_error_code and
 * delivery_updated_at, all null for sends made before delivery tracking.
 *
 * @param {{
 *   scheduleId?:   number|null,
 *   volunteerId?:  number|null,
 *   shiftId?:      number|null,
 *   status?:       string|null,
 *   year?:         number|null,
 * }} filters
 * @returns {Promise<Array>}
 */
export async function getAlertLog(filters = {}) {
    const result = await exec(`
        SELECT
            sal.id, sal.schedule_id, sal.shift_id, sal.volunteer_id,
            sal.alert_category, sal.sent_at, sal.phone, sal.twilio_sid,
            sal.status, sal.error_msg,
            vi.firstName, vi.lastName,
            sh.label     AS shift_label,
            sh.start_time,
            cd.convention_date,
            cd.label     AS day_label,
            sched.name   AS schedule_name,
            md.status        AS delivery_status,
            md.error_code    AS delivery_error_code,
            md.updated_at    AS delivery_updated_at
        FROM dbo.shift_alert_log sal
        JOIN dbo.volunteer_in          vi    ON vi.id    = sal.volunteer_id
        JOIN dbo.shifts                sh    ON sh.id    = sal.shift_id
        JOIN dbo.sessions              sess  ON sess.id  = sh.session_id
        JOIN dbo.convention_days       cd    ON cd.id    = sess.convention_day_id
        LEFT JOIN dbo.shift_alert_schedules sched ON sched.id = sal.schedule_id
        LEFT JOIN dbo.message_deliveries md
               ON md.provider_sid = sal.twilio_sid AND sal.twilio_sid IS NOT NULL
        WHERE (@scheduleId  IS NULL OR sal.schedule_id  = @scheduleId)
          AND (@volunteerId IS NULL OR sal.volunteer_id = @volunteerId)
          AND (@shiftId     IS NULL OR sal.shift_id     = @shiftId)
          AND (@status      IS NULL OR sal.status       = @status)
          AND (@year        IS NULL OR cd.year          = @year)
        ORDER BY sal.sent_at DESC;
    `, (req) => {
        req.input('scheduleId', sql.Int, filters.scheduleId || null);
        req.input('volunteerId', sql.Int, filters.volunteerId || null);
        req.input('shiftId', sql.Int, filters.shiftId || null);
        req.input('status', sql.NVarChar(10), filters.status || null);
        req.input('year', sql.Int, filters.year || null);
    });
    return result.recordset || [];
}

// ============================================================
// DASHBOARD — volunteer shifts for home page
// ============================================================

/**
 * Find today's convention day, or the next upcoming one, for the given year.
 *
 * @param {number} year
 * @returns {Promise<{id:number, label:string, convention_date:string}|null>}
 */
export async function getVolunteerDashboardDay(year) {
    const result = await exec(
        `SELECT TOP 1
             cd.id,
             cd.label,
             CONVERT(VARCHAR(10), cd.convention_date, 120) AS convention_date
         FROM dbo.convention_days cd
         WHERE YEAR(cd.convention_date) = @year
           AND cd.convention_date >= CAST(GETUTCDATE() AS DATE)
         ORDER BY cd.convention_date ASC;`,
        (req) => req.input('year', sql.Int, year),
    );
    return result.recordset?.[0] || null;
}

/**
 * Get a volunteer's slot assignments for one convention day, with the
 * seat's role and duty and each location's leaders (3.4.0: lead and
 * assistant seats, the volunteer themself left out).
 *
 * @param {number} volunteerId
 * @param {number} dayId
 * @returns {Promise<Array<{
 *   schedule_assignment_id: number,
 *   shift_label: string,
 *   dept_key: string|null,
 *   dept_name: string,
 *   dept_color: string|null,  crew colour from crew setup (3.3.0)
 *   dept_icon: string|null,   crew icon from crew setup (3.7.0)
 *   start_time: string|null,
 *   end_time: string|null,
 *   location_name: string,
 *   role_name: string, role_short: string, role_tier: string,
 *   role_color: string|null, member_roles: number, duty: string|null,
 *   leaders: LocationLeader[],
 *   neighbours: import('./scheduleNeighbours.js').NeighbourGroup[]
 * }>>}  neighbours (3.11.0): with / before / after you, for crews with
 *       neighbouring contacts on schedules; else [].
 */
export async function getVolunteerShiftsForDay(volunteerId, dayId) {
    /** @param {Date|string|null} t @returns {string|null} */
    function fmtT(t) {
        if (!t) return null;
        const d = t instanceof Date ? t : new Date(t);
        const h = d.getUTCHours(), m = d.getUTCMinutes(), ap = h >= 12 ? 'PM' : 'AM';
        return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${ap}`;
    }

    const shiftRes = await exec(
        `SELECT
             ssa.schedule_assignment_id,
             sh.label      AS shift_label,
             sc.dept_key,
             sc.name       AS dept_name,
             sc.color      AS dept_color,
             sc.icon       AS dept_icon,
             sh.start_time AS shift_start,
             sh.end_time   AS shift_end,
             sh.category_id,
             lt.name       AS location_name,
             ${seatRoleSelectSql('ssa', 'sa', 'cr')}
         FROM dbo.shift_slot_assignments ssa
         JOIN dbo.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
         JOIN dbo.shifts sh               ON sh.id = sa.shift_id
         LEFT JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
         JOIN dbo.sessions sess           ON sess.id = sh.session_id
         JOIN dbo.locations_tasks lt      ON lt.id = sa.location_task_id
         LEFT JOIN dbo.crew_roles cr      ON cr.id = ssa.role_id
         WHERE ssa.volunteer_id      = @volId
           AND ssa.convention_day_id = @dayId
         ORDER BY sh.start_time;`,
        (req) => {
            req.input('volId', sql.Int, volunteerId);
            req.input('dayId', sql.Int, dayId);
        },
    );

    if (!shiftRes.recordset?.length) return [];

    // The leaders of every location this volunteer is on (3.4.0)
    const leaderMap = await getLocationLeaders(
        shiftRes.recordset.map((r) => r.schedule_assignment_id),
    );
    // With / before / after you (3.11.0)
    const neighbourMap = await neighbourGroupsForSeats(
        shiftRes.recordset.map((r) => ({
            assignment_id: r.schedule_assignment_id,
            category_id: r.category_id ?? null,
            location_name: r.location_name,
            dept_name: r.dept_name || r.dept_key,
            start_time: fmtT(r.shift_start),
            end_time: fmtT(r.shift_end),
        })),
        volunteerId,
    );

    return shiftRes.recordset.map((r) => ({
        schedule_assignment_id: r.schedule_assignment_id,
        shift_label: r.shift_label,
        dept_key: r.dept_key,
        dept_name: r.dept_name || r.dept_key,
        dept_color: r.dept_color || null,
        dept_icon: normalizeIconName(r.dept_icon),
        start_time: fmtT(r.shift_start),
        end_time: fmtT(r.shift_end),
        location_name: r.location_name,
        ...seatRoleFields(r),
        leaders: (leaderMap.get(r.schedule_assignment_id) || [])
            .filter((l) => l.volunteer_id !== volunteerId),
        neighbours: neighbourMap.get(r.schedule_assignment_id) || [],
    }));
}

// ============================================================
// OVERSIGHT STRUCTURE
// ============================================================

/**
 * Fetch all oversight structure nodes as a flat list, sorted for tree rendering.
 *
 * @returns {Promise<Array<{id, parent_id, role_title, sort_order, volunteer_id, firstName, lastName, phone}>>}
 */
export async function getOversightStructure() {
    const result = await exec(
        `SELECT
             ch.id,
             ch.parent_id,
             ch.role_title,
             ch.sort_order,
             ch.volunteer_id,
             v.firstName,
             v.lastName,
             v.phone,
             v.email
         FROM dbo.oversight_structure ch
         LEFT JOIN dbo.volunteer_in v ON v.id = ch.volunteer_id
         ORDER BY ch.parent_id, ch.sort_order;`,
    );
    return result.recordset || [];
}

/**
 * Fill empty oversight-structure boxes in the current department with the
 * person who held each one last year (phase 3d-7f "Copy from last year").
 * Uses oversight_structure_history (saved by the year rollover), the most
 * recent year for each box. Only people who are still members of the
 * department, have a name, and hold an Oversight-tier (3) or higher
 * position or a department-admin position, are brought back; boxes that already have
 * someone are left alone.
 *
 * Runs in the request's department scope.
 *
 * @returns {Promise<{ filled: number, skipped: number }>} skipped: boxes with
 *          a last-year name that didn't qualify.
 */
export async function copyOversightNamesFromLastYear() {
    const result = await exec(
        `DECLARE @dept INT = CAST(SESSION_CONTEXT(N'department_id') AS INT);
         DECLARE @last TABLE (node_id INT PRIMARY KEY, volunteer_id INT);

         INSERT INTO @last (node_id, volunteer_id)
         SELECT h.node_id, h.volunteer_id
         FROM   dbo.oversight_structure_history h
         JOIN   dbo.oversight_structure os ON os.id = h.node_id AND os.volunteer_id IS NULL
         WHERE  h.department_id = @dept
           AND  h.volunteer_id IS NOT NULL
           AND  h.year = (SELECT MAX(h2.year) FROM dbo.oversight_structure_history h2
                          WHERE h2.node_id = h.node_id AND h2.volunteer_id IS NOT NULL);

         UPDATE os
         SET    volunteer_id = l.volunteer_id
         FROM   dbo.oversight_structure os
         JOIN   @last l ON l.node_id = os.id
         JOIN   dbo.volunteer_in v ON v.id = l.volunteer_id
         WHERE  (LTRIM(RTRIM(ISNULL(v.firstName, N''))) <> N'' OR LTRIM(RTRIM(ISNULL(v.lastName, N''))) <> N'')
           AND  EXISTS (SELECT 1
                        FROM   dbo.member_positions mp
                        JOIN   dbo.positions p ON p.id = mp.position_id AND p.active = 1
                        WHERE  mp.volunteer_id = l.volunteer_id AND mp.department_id = @dept
                          AND  (p.tier >= 3 OR p.is_department_admin = 1));
         DECLARE @filled INT = @@ROWCOUNT;

         SELECT @filled AS filled, (SELECT COUNT(*) FROM @last) - @filled AS skipped;`,
    );
    const row = result.recordset?.[0] ?? {};
    return { filled: row.filled ?? 0, skipped: row.skipped ?? 0 };
}

/**
 * Add a node to the oversight structure.
 *
 * @param {{volunteer_id:number|null, parent_id:number|null, role_title:string, sort_order:number}} opts
 * @returns {Promise<number>} New node id.
 */
export async function addOversightStructureNode({ volunteer_id, parent_id, role_title, sort_order }) {
    const result = await exec(
        `INSERT INTO dbo.oversight_structure (volunteer_id, parent_id, role_title, sort_order)
         OUTPUT INSERTED.id
         VALUES (@volId, @parentId, @title, @sortOrder);`,
        (req) => {
            req.input('volId', sql.Int, volunteer_id ?? null);
            req.input('parentId', sql.Int, parent_id ?? null);
            req.input('title', sql.NVarChar(100), role_title || '');
            req.input('sortOrder', sql.Int, sort_order ?? 0);
        },
    );
    return result.recordset?.[0]?.id;
}

/**
 * Bulk-save the full oversight structure (sort_order + parent_id for every node).
 * Called after any drag/reorder/indent operation.
 *
 * @param {Array<{id:number, parent_id:number|null, sort_order:number, role_title:string, volunteer_id:number|null}>} nodes
 * @returns {Promise<void>}
 */
export async function saveOversightStructureOrder(nodes) {
    for (const n of nodes) {
        await exec(
            `UPDATE dbo.oversight_structure
             SET parent_id = @parentId, sort_order = @sortOrder,
                 volunteer_id = @volId, role_title = @title
             WHERE id = @id;`,
            (req) => {
                req.input('id', sql.Int, n.id);
                req.input('parentId', sql.Int, n.parent_id ?? null);
                req.input('sortOrder', sql.Int, n.sort_order ?? 0);
                req.input('volId', sql.Int, n.volunteer_id ?? null);
                req.input('title', sql.NVarChar(100), n.role_title || '');
            },
        );
    }
}



/**
 * Check whether a T-15 alert was successfully sent to a volunteer for a
 * specific shift. Used to gate SMS check-in so attendance can only be
 * recorded via a T-15 reply, not an advance alert reply.
 *
 * @param {number} volunteerId
 * @param {number} shiftId
 * @returns {Promise<boolean>}
 */
export async function hasT15AlertBeenSent(volunteerId, shiftId) {
    const result = await exec(`
        SELECT 1
        FROM dbo.shift_alert_log
        WHERE volunteer_id   = @volunteerId
          AND shift_id       = @shiftId
          AND alert_category = 't15min'
          AND status         = 'sent';
    `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
        req.input('shiftId', sql.Int, shiftId);
    });
    return (result.recordset?.length ?? 0) > 0;
}

/**
 * Return a preview of shifts that would be targeted by a schedule's next send.
 * Returns distinct shifts with eligible recipient counts — not per-volunteer rows.
 * Used by the shift alerts UI to show the "next alert" summary on each card.
 *
 * For t15min schedules, fireDate should be today in Eastern time.
 *
 * @param {{
 *   scheduleId:      number,
 *   alertCategory:   string,
 *   fireDate:        string,
 *   departments:     string|null,
 *   includeNullDept: boolean,
 *   year:            number,
 * }} params
 * @returns {Promise<Array<{
 *   shift_id:        number,
 *   shift_label:     string,
 *   start_time:      string,
 *   convention_date: string,
 *   day_label:       string,
 *   department:      string|null,
 *   event_type_name: string,
 *   recipient_count: number,
 * }>>}
 */

/**
 * Look up the convention_day_id from shift_slot_assignments for a given
 * volunteer + shift pair. This is the "scheduler day" — the day the volunteer
 * was actually placed on — which may differ from the day derived via the
 * sessions chain if old test days exist in the DB.
 *
 * Used to ensure attendance rows are written with the correct convention_day_id
 * so the scheduler badge poller can find them.
 *
 * @param {number} volunteerId
 * @param {number} shiftId
 * @returns {Promise<number|null>}
 */
export async function getSchedulerDayForVolunteerShift(volunteerId, shiftId) {
    const result = await exec(`
        SELECT TOP 1 ssa.convention_day_id
        FROM dbo.shift_slot_assignments ssa
        JOIN dbo.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
        WHERE ssa.volunteer_id = @volunteerId
          AND sa.shift_id      = @shiftId;
    `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
        req.input('shiftId', sql.Int, shiftId);
    });
    return result.recordset?.[0]?.convention_day_id ?? null;
}

/**
 * Look up a shift by its SMS reply code for the incoming webhook.
 * Filters to the current year and shifts whose convention_date is today
 * or later (with a -1 day buffer for timezone tolerance).
 *
 * @param {string} smsCode  - e.g. "FRLG1" (matched case-insensitively)
 * @param {number} year     - Convention year (e.g. 2026)
 * @returns {Promise<{ shift_id: number }|null>}
 */
export async function findShiftBySmsCode(smsCode, year) {
    const result = await exec(`
        SELECT TOP 1
            sh.id AS shift_id
        FROM dbo.shifts sh
        JOIN dbo.sessions        sess ON sess.id = sh.session_id
        JOIN dbo.convention_days cd   ON cd.id   = sess.convention_day_id
        WHERE UPPER(sh.sms_code) = UPPER(@smsCode)
          AND cd.year             = @year
          AND cd.convention_date >= CONVERT(DATE, DATEADD(DAY, -1, GETUTCDATE()))
        ORDER BY cd.convention_date ASC;
    `, (req) => {
        req.input('smsCode', sql.NVarChar(8), smsCode);
        req.input('year', sql.Int, year);
    });
    return result.recordset?.[0] || null;
}

export async function getSchedulePreview(params) {
    const { scheduleId, alertCategory, fireDate, departments, includeNullDept, year } = params;
    const result = await exec(`
        SELECT
            sh.id                AS shift_id,
            sh.label             AS shift_label,
            sh.start_time,
            sc.dept_key AS department,
            CONVERT(VARCHAR(10), cd.convention_date, 120) AS convention_date,
            cd.label             AS day_label,
            sc.name              AS event_type_name,
            COUNT(DISTINCT vi.id) AS recipient_count
        FROM dbo.shifts sh
        JOIN dbo.sessions               sess ON sess.id  = sh.session_id
        JOIN dbo.convention_days        cd   ON cd.id    = sess.convention_day_id
        LEFT JOIN dbo.scheduler_categories sc ON sc.id   = sh.category_id
        JOIN dbo.schedule_assignments   sa   ON sa.shift_id = sh.id
        JOIN dbo.shift_slot_assignments ssa  ON ssa.schedule_assignment_id = sa.id
        JOIN dbo.volunteer_in           vi   ON vi.id    = ssa.volunteer_id
        WHERE vi.sms_shift_alerts_opt_in = 1
          AND vi.sms_opted_in            = 1
          AND vi.smsCapable              = 1
          AND vi.phone                   IS NOT NULL
          AND sh.sms_code                IS NOT NULL
          AND cd.year                    = @year
          AND (
              (@category = 'next_day'     AND cd.convention_date = DATEADD(DAY, 1, @fireDate))
           OR (@category = 'same_day'     AND cd.convention_date = @fireDate)
           OR (@category = 'all_upcoming' AND cd.convention_date >= @fireDate)
           OR (@category = 't15min'       AND cd.convention_date BETWEEN @fireDate AND DATEADD(DAY, 1, @fireDate))
          )
          AND (
              @departments IS NULL
           OR (sh.category_id IS NULL AND @includeNullDept = 1)
           OR EXISTS (
                  SELECT 1 FROM OPENJSON(@departments) j WHERE j.[value] = sc.dept_key
              )
          )
          AND NOT EXISTS (
              SELECT 1 FROM dbo.shift_alert_log sal
              WHERE sal.schedule_id  = CASE WHEN @category = 't15min' THEN NULL ELSE @scheduleId END
                AND sal.shift_id     = sh.id
                AND sal.volunteer_id = vi.id
                AND sal.alert_category = @category
                AND sal.status       = 'sent'
          )
        GROUP BY
            sh.id, sh.label, sh.start_time, sc.dept_key,
            cd.convention_date, cd.label, sc.name
        ORDER BY cd.convention_date, sh.start_time;
    `, (req) => {
        req.input('year', sql.Int, year);
        req.input('scheduleId', sql.Int, scheduleId);
        req.input('category', sql.NVarChar(20), alertCategory);
        req.input('fireDate', sql.Date, fireDate);
        req.input('departments', sql.NVarChar(500), departments || null);
        req.input('includeNullDept', sql.Bit, includeNullDept ? 1 : 0);
    });
    return result.recordset || [];
}

/**
 * Delete an oversight structure node. Children are promoted to the deleted
 * node's parent (so the subtree collapses up one level rather than orphaning).
 *
 * @param {number} id
 * @returns {Promise<void>}
 */
export async function deleteOversightStructureNode(id) {
    const nodeRes = await exec(
        `SELECT parent_id FROM dbo.oversight_structure WHERE id = @id;`,
        (req) => req.input('id', sql.Int, id),
    );
    const parentId = nodeRes.recordset?.[0]?.parent_id ?? null;

    await exec(
        `UPDATE dbo.oversight_structure SET parent_id = @parentId WHERE parent_id = @id;`,
        (req) => { req.input('parentId', sql.Int, parentId); req.input('id', sql.Int, id); },
    );
    await exec(
        `DELETE FROM dbo.oversight_structure WHERE id = @id;`,
        (req) => req.input('id', sql.Int, id),
    );
}

// ============================================================
// BUG REPORTS
// ============================================================

/**
 * Insert a new bug report submitted by a logged-in volunteer.
 *
 * @param {{
 *   volunteerId: number,
 *   description: string,
 *   steps?:      string|null,
 *   pageUrl?:    string|null,
 *   userAgent?:  string|null,
 * }} data
 * @returns {Promise<number>} The new report id.
 */
export async function createBugReport({ volunteerId, description, steps = null, pageUrl = null, userAgent = null }) {
    const result = await exec(`
        INSERT INTO dbo.bug_reports
            (volunteer_id, description, steps, page_url, user_agent)
        OUTPUT INSERTED.id
        VALUES
            (@volunteerId, @description, @steps, @pageUrl, @userAgent);
    `, (req) => {
        req.input('volunteerId', sql.Int, volunteerId);
        req.input('description', sql.NVarChar(sql.MAX), description);
        req.input('steps', sql.NVarChar(sql.MAX), steps || null);
        req.input('pageUrl', sql.NVarChar(500), pageUrl || null);
        req.input('userAgent', sql.NVarChar(500), userAgent || null);
    });

    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error('INSERT bug_reports did not return id.');
    return id;
}

/**
 * Fetch all bug reports ordered by created_at DESC.
 * Joins volunteer name for display.
 *
 * @param {{ status?: string|null }} [filters={}]
 * @returns {Promise<Array<{
 *   id:           number,
 *   volunteer_id: number|null,
 *   firstName:    string|null,
 *   lastName:     string|null,
 *   description:  string,
 *   steps:        string|null,
 *   page_url:     string|null,
 *   user_agent:   string|null,
 *   status:       string,
 *   solution:     string|null,
 *   files_touched: string|null,
 *   resolved_by:  string|null,
 *   fixed_at:     Date|null,
 *   created_at:   Date,
 * }>>}
 */
export async function getBugReports({ status = null } = {}) {
    const where = status ? 'WHERE br.status = @status' : '';

    const result = await exec(`
        SELECT
            br.id,
            br.volunteer_id,
            v.firstName,
            v.lastName,
            br.description,
            br.steps,
            br.page_url,
            br.user_agent,
            br.status,
            br.solution,
            br.files_touched,
            br.resolved_by,
            br.fixed_at,
            br.created_at
        FROM dbo.bug_reports br
        LEFT JOIN dbo.volunteer_in v ON v.id = br.volunteer_id
        ${where}
        ORDER BY br.created_at DESC;
    `, (req) => {
        if (status) req.input('status', sql.NVarChar(20), status);
    });

    return result.recordset || [];
}

/**
 * Update the resolution fields on a bug report.
 * Called from the admin bug reports page.
 *
 * @param {number} id
 * @param {{
 *   status:        string,
 *   solution?:     string|null,
 *   filesTouched?: string|null,
 *   fixedAt?:      string|null,
 * }} data
 * @param {string} resolvedBy
 * @returns {Promise<boolean>} True if a row was updated.
 */
export async function updateBugReport(id, { status, solution = null, filesTouched = null, fixedAt = null }, resolvedBy) {
    const result = await exec(`
        UPDATE dbo.bug_reports
        SET status        = @status,
            solution      = @solution,
            files_touched = @filesTouched,
            fixed_at      = @fixedAt,
            resolved_by   = @resolvedBy
        WHERE id = @id;
    `, (req) => {
        req.input('id', sql.Int, id);
        req.input('status', sql.NVarChar(20), status);
        req.input('solution', sql.NVarChar(sql.MAX), solution || null);
        req.input('filesTouched', sql.NVarChar(sql.MAX), filesTouched || null);
        req.input('fixedAt', sql.DateTime2, fixedAt ? new Date(fixedAt) : null);
        req.input('resolvedBy', sql.NVarChar(100), resolvedBy || null);
    });

    return (result.rowsAffected?.[0] ?? 0) > 0;
}

// ============================================================
// SIGNS — Templates and placements
// ============================================================

/**
 * Fetch all sign templates ordered by sign_text.
 * Excludes archived templates by default.
 * Includes a placement_count subquery so the list page can show usage at a glance.
 *
 * @param {{ includeArchived?: boolean }} [options={}]
 * @returns {Promise<Array<{
 *   sign_id:         number,
 *   sign_text:       string,
 *   arrow_direction: string|null,
 *   description:     string|null,
 *   placement_count: number,
 *   created_by:      string,
 *   created_at:      Date,
 *   updated_at:      Date,
 *   is_archived:     boolean,
 * }>>}
 */
/**
 * Compute a short (≤3 char) abbreviation from sign text using a deterministic
 * heuristic. Returned as a fallback when `signs.abbreviation` is NULL —
 * admins can override it in the Sign Builder.
 *
 * KEEP IN SYNC with the matching function in public/js/signsBuilder.js — the
 * client previews the same suggestion in the builder UI, so divergence would
 * cause the placeholder to disagree with what the server eventually returns.
 *
 * Rules:
 *   - Strip punctuation, normalise hyphens/underscores/slashes to spaces
 *   - Drop stop words ("the", "a", "an", "of", "&")
 *   - Single word ≤ 3 chars → use as-is
 *   - Single word with trailing digits → first letter + digits ("Lot7" → "L7")
 *   - Single word > 3 chars → first 3 letters
 *   - Multi-word → first letter of each (digits kept whole), capped at 3 chars
 *
 * @param {string} text  Sign template text.
 * @returns {string} Uppercase abbreviation, or '?' for empty/invalid input.
 */
export function computeSignAbbreviation(text) {
    if (!text || typeof text !== 'string') return '?';

    const cleaned = text
        .trim()
        .replace(/[^\w\s&-]/g, ' ')
        .replace(/[-_/]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!cleaned) return '?';

    const STOP_WORDS = new Set(['the', 'of', '&']);
    const words = cleaned
        .split(' ')
        .filter((w) => w && !STOP_WORDS.has(w.toLowerCase()));
    if (words.length === 0) return '?';

    if (words.length === 1) {
        const w = words[0];
        if (w.length <= 3) return w.toUpperCase();
        const m = w.match(/^([A-Za-z]+)(\d+)$/);
        if (m) return (m[1][0] + m[2]).toUpperCase().substring(0, 3);
        return w.substring(0, 3).toUpperCase();
    }

    const parts = words.map((w) => (/^\d+$/.test(w) ? w : w[0]));
    return parts.join('').toUpperCase().substring(0, 3);
}

export async function getSigns({ includeArchived = false } = {}) {
    const where = includeArchived ? '' : 'WHERE s.is_archived = 0';
    const result = await exec(`
        SELECT
            s.sign_id,
            s.sign_text,
            s.arrow_direction,
            s.abbreviation,
            s.sign_category,
            s.description,
            s.created_by,
            s.created_at,
            s.updated_at,
            s.is_archived,
            (SELECT COUNT(*) FROM dbo.sign_attachments a WHERE a.sign_id = s.sign_id) AS placement_count
        FROM dbo.signs s
        ${where}
        ORDER BY s.sign_text;
    `);
    const rows = result.recordset || [];
    // Inject computed abbreviation when the override column is NULL so the
    // client never has to deal with missing values. Empty string overrides
    // are also treated as "no override".
    return rows.map((r) => ({
        ...r,
        abbreviation: r.abbreviation || computeSignAbbreviation(r.sign_text),
    }));
}

/**
 * Fetch one sign template by id, with its placements attached as an array.
 *
 * @param {number} signId
 * @returns {Promise<object|null>} The sign row with .placements appended, or null if not found.
 */
export async function getSignById(signId) {
    const signRes = await exec(
        `SELECT * FROM dbo.signs WHERE sign_id = @signId;`,
        (req) => req.input('signId', sql.Int, signId),
    );
    const sign = signRes.recordset?.[0];
    if (!sign) return null;

    // Expose both the raw override (for the builder edit form, which
    // needs to know whether the value came from the user vs the
    // heuristic so it can re-suggest on sign-text changes) AND the
    // resolved value (for any consumer that just wants the final string).
    sign.abbreviation_override = sign.abbreviation || null;
    sign.abbreviation = sign.abbreviation || computeSignAbbreviation(sign.sign_text);

    const attRes = await exec(
        `SELECT a.*, s2.sign_text, s2.sign_category
         FROM dbo.sign_attachments a
         INNER JOIN dbo.sign_locations l ON l.location_id = a.location_id
         INNER JOIN dbo.signs s2 ON a.sign_id = s2.sign_id
         WHERE a.sign_id = @signId
         ORDER BY a.created_at;`,
        (req) => req.input('signId', sql.Int, signId),
    );
    sign.attachments = attRes.recordset || [];
    return sign;
}

/**
 * Insert a new sign template.
 *
 * @param {{
 *   signText:        string,
 *   arrowDirection?: string|null,
 *   description?:    string|null,
 * }} data
 * @param {string} createdBy - Email or identifier of the user creating the sign.
 * @returns {Promise<number>} The new sign_id.
 */
export async function createSign(
    { signText, arrowDirection = null, abbreviation = null, signCategory = null, description = null },
    createdBy,
) {
    const result = await exec(`
        INSERT INTO dbo.signs (sign_text, arrow_direction, abbreviation, sign_category, description, created_by)
        OUTPUT INSERTED.sign_id
        VALUES (@signText, @arrowDirection, @abbreviation, @signCategory, @description, @createdBy);
    `, (req) => {
        req.input('signText', sql.NVarChar(100), signText);
        req.input('arrowDirection', sql.NVarChar(20), arrowDirection || null);
        req.input('abbreviation', sql.NVarChar(6), abbreviation || null);
        req.input('signCategory', sql.NVarChar(20), signCategory || null);
        req.input('description', sql.NVarChar(500), description || null);
        req.input('createdBy', sql.NVarChar(100), createdBy);
    });

    const id = result.recordset?.[0]?.sign_id;
    if (!id) throw new Error('INSERT signs did not return sign_id.');
    return id;
}

/**
 * Update an existing sign template's editable fields.
 *
 * @param {number} signId
 * @param {{
 *   signText:        string,
 *   arrowDirection?: string|null,
 *   description?:    string|null,
 * }} data
 * @returns {Promise<boolean>} True if a row was updated.
 */
export async function updateSign(
    signId,
    { signText, arrowDirection = null, abbreviation = null, signCategory = null, description = null },
) {
    const result = await exec(`
        UPDATE dbo.signs
        SET sign_text       = @signText,
            arrow_direction = @arrowDirection,
            abbreviation    = @abbreviation,
            sign_category   = @signCategory,
            description     = @description,
            updated_at      = SYSUTCDATETIME()
        WHERE sign_id = @signId;
    `, (req) => {
        req.input('signId', sql.Int, signId);
        req.input('signText', sql.NVarChar(100), signText);
        req.input('arrowDirection', sql.NVarChar(20), arrowDirection || null);
        req.input('abbreviation', sql.NVarChar(6), abbreviation || null);
        req.input('signCategory', sql.NVarChar(20), signCategory || null);
        req.input('description', sql.NVarChar(500), description || null);
    });
    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Archive (soft-delete) a sign template.
 * Existing attachments pointing at this sign remain intact; the FK keeps
 * historical attachments valid even after the template is hidden from the picker.
 *
 * @param {number} signId
 * @returns {Promise<boolean>}
 */
export async function archiveSign(signId) {
    const result = await exec(`
        UPDATE dbo.signs
        SET is_archived = 1,
            updated_at  = SYSUTCDATETIME()
        WHERE sign_id = @signId;
    `, (req) => req.input('signId', sql.Int, signId));
    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Restore an archived sign template (3.2.1, TODO #13): it shows in the Sign
 * Library and the map's sign picker again. Its placements were never
 * removed, so they need nothing.
 *
 * @param {number} signId
 * @returns {Promise<boolean>} True when an archived sign was restored.
 */
export async function unarchiveSign(signId) {
    const result = await exec(`
        UPDATE dbo.signs
        SET is_archived = 0,
            updated_at  = SYSUTCDATETIME()
        WHERE sign_id = @signId AND is_archived = 1;
    `, (req) => req.input('signId', sql.Int, signId));
    return (result.rowsAffected?.[0] ?? 0) > 0;
}

// ═══════════════════════════════════════════════════════════════
//  SIGN LOCATIONS (physical mounting points)
// ═══════════════════════════════════════════════════════════════

/**
 * Fetch all sign locations with their nested attachments.
 *
 * Each location includes an `attachments` array of sign templates
 * mounted on it, sorted by `sort_order`. Each attachment carries
 * the resolved abbreviation (override or heuristic).
 *
 * @returns {Promise<Array<object>>}
 */
export async function getSignLocations() {
    const result = await exec(`
        SELECT
            l.location_id,
            /*
             * User-facing placement ID ("P12" in the UI). Computed as a
             * dense rank over creation order so numbering is always
             * sequential with no gaps — deleting a location shifts all
             * later numbers up by one. Intentionally NOT a stored
             * column: printed materials reference the numbering as of
             * their print date.
             */
            DENSE_RANK() OVER (ORDER BY l.location_id) AS placement_number,
            l.latitude,
            l.longitude,
            l.mount_type,
            l.front_bearing,
            l.marker_color,
            l.location_notes,
            l.photo_url,
            l.photo_taken_by,
            l.photo_taken_at,
            l.sv_pano_id,
            l.sv_heading,
            l.sv_pitch,
            l.sv_fov,
            l.created_by,
            l.created_at,
            a.attachment_id,
            a.sign_id,
            s.sign_text,
            s.abbreviation,
            s.sign_category,
            s.arrow_direction AS template_arrow_direction,
            a.face,
            a.sort_order,
            a.arrow_direction,
            a.status,
            a.installed_by,
            a.installed_at,
            a.removed_at,
            a.created_by  AS attachment_created_by,
            a.created_at  AS attachment_created_at
        FROM dbo.sign_locations l
        LEFT JOIN dbo.sign_attachments a ON l.location_id = a.location_id
        LEFT JOIN dbo.signs s ON a.sign_id = s.sign_id
        ORDER BY l.location_id, a.sort_order;
    `);

    const rows = result.recordset || [];
    /** @type {Map<number, object>} */
    const map = new Map();

    rows.forEach((r) => {
        if (!map.has(r.location_id)) {
            map.set(r.location_id, {
                location_id: r.location_id,
                placement_number: r.placement_number,
                latitude: r.latitude,
                longitude: r.longitude,
                mount_type: r.mount_type,
                front_bearing: r.front_bearing,
                marker_color: r.marker_color,
                location_notes: r.location_notes,
                photo_url: r.photo_url,
                photo_taken_by: r.photo_taken_by,
                photo_taken_at: r.photo_taken_at,
                sv_pano_id: r.sv_pano_id || null,
                sv_heading: r.sv_heading != null ? Number(r.sv_heading) : null,
                sv_pitch: r.sv_pitch != null ? Number(r.sv_pitch) : null,
                sv_fov: r.sv_fov != null ? Number(r.sv_fov) : null,
                created_by: r.created_by,
                created_at: r.created_at,
                attachments: [],
            });
        }
        if (r.attachment_id) {
            map.get(r.location_id).attachments.push({
                attachment_id: r.attachment_id,
                sign_id: r.sign_id,
                sign_text: r.sign_text,
                abbreviation: r.abbreviation || computeSignAbbreviation(r.sign_text),
                sign_category: r.sign_category || null,
                template_arrow_direction: r.template_arrow_direction,
                face: r.face,
                sort_order: r.sort_order,
                arrow_direction: r.arrow_direction,
                status: r.status,
                installed_by: r.installed_by,
                installed_at: r.installed_at,
                removed_at: r.removed_at,
                created_by: r.attachment_created_by,
                created_at: r.attachment_created_at,
            });
        }
    });

    return Array.from(map.values());
}

/**
 * Fetch one sign location by id, with nested attachments.
 *
 * @param {number} locationId
 * @returns {Promise<object|null>}
 */
export async function getSignLocationById(locationId) {
    const result = await exec(`
        SELECT
            l.location_id,
            l.latitude,
            l.longitude,
            l.mount_type,
            l.front_bearing,
            l.marker_color,
            l.location_notes,
            l.photo_url,
            l.photo_taken_by,
            l.photo_taken_at,
            l.sv_pano_id,
            l.sv_heading,
            l.sv_pitch,
            l.sv_fov,
            l.created_by,
            l.created_at,
            a.attachment_id,
            a.sign_id,
            s.sign_text,
            s.abbreviation,
            s.sign_category,
            s.arrow_direction AS template_arrow_direction,
            a.face,
            a.sort_order,
            a.arrow_direction,
            a.status,
            a.installed_by,
            a.installed_at,
            a.removed_at,
            a.created_by  AS attachment_created_by,
            a.created_at  AS attachment_created_at
        FROM dbo.sign_locations l
        LEFT JOIN dbo.sign_attachments a ON l.location_id = a.location_id
        LEFT JOIN dbo.signs s ON a.sign_id = s.sign_id
        WHERE l.location_id = @locationId
        ORDER BY a.sort_order;
    `, (req) => req.input('locationId', sql.Int, locationId));

    const rows = result.recordset || [];
    if (rows.length === 0) return null;

    const r0 = rows[0];
    const location = {
        location_id: r0.location_id,
        latitude: r0.latitude,
        longitude: r0.longitude,
        mount_type: r0.mount_type,
        front_bearing: r0.front_bearing,
        marker_color: r0.marker_color,
        location_notes: r0.location_notes,
        photo_url: r0.photo_url,
        photo_taken_by: r0.photo_taken_by,
        photo_taken_at: r0.photo_taken_at,
        sv_pano_id: r0.sv_pano_id || null,
        sv_heading: r0.sv_heading != null ? Number(r0.sv_heading) : null,
        sv_pitch: r0.sv_pitch != null ? Number(r0.sv_pitch) : null,
        sv_fov: r0.sv_fov != null ? Number(r0.sv_fov) : null,
        created_by: r0.created_by,
        created_at: r0.created_at,
        attachments: [],
    };

    rows.forEach((r) => {
        if (r.attachment_id) {
            location.attachments.push({
                attachment_id: r.attachment_id,
                sign_id: r.sign_id,
                sign_text: r.sign_text,
                abbreviation: r.abbreviation || computeSignAbbreviation(r.sign_text),
                sign_category: r.sign_category || null,
                template_arrow_direction: r.template_arrow_direction,
                face: r.face,
                sort_order: r.sort_order,
                arrow_direction: r.arrow_direction,
                status: r.status,
                installed_by: r.installed_by,
                installed_at: r.installed_at,
                removed_at: r.removed_at,
                created_by: r.attachment_created_by,
                created_at: r.attachment_created_at,
            });
        }
    });

    return location;
}

/**
 * Create a new sign location (no attachments yet).
 *
 * @param {{
 *   latitude:      number,
 *   longitude:     number,
 *   mountType?:    string|null,
 *   frontBearing?: number|null,
 *   markerColor?:  string|null,
 *   locationNotes?: string|null,
 * }} data
 * @param {string} createdBy
 * @returns {Promise<number>} The new location_id.
 */
export async function createSignLocation(data, createdBy) {
    const result = await exec(`
        INSERT INTO dbo.sign_locations
            (latitude, longitude, mount_type, front_bearing,
             marker_color, location_notes, created_by)
        OUTPUT INSERTED.location_id
        VALUES
            (@lat, @lng, @mountType, @frontBearing,
             @markerColor, @locationNotes, @createdBy);
    `, (req) => {
        req.input('lat', sql.Decimal(10, 7), data.latitude);
        req.input('lng', sql.Decimal(10, 7), data.longitude);
        req.input('mountType', sql.NVarChar(20), data.mountType || null);
        req.input('frontBearing', sql.Decimal(5, 1), data.frontBearing ?? null);
        req.input('markerColor', sql.NVarChar(20), data.markerColor || null);
        req.input('locationNotes', sql.NVarChar(500), data.locationNotes || null);
        req.input('createdBy', sql.NVarChar(100), createdBy);
    });

    const id = result.recordset?.[0]?.location_id;
    if (!id) throw new Error('INSERT sign_locations did not return location_id.');
    return id;
}

/**
 * Update a sign location's metadata (coordinates, mount type, etc.).
 *
 * @param {number} locationId
 * @param {{
 *   latitude:      number,
 *   longitude:     number,
 *   mountType?:    string|null,
 *   frontBearing?: number|null,
 *   markerColor?:  string|null,
 *   locationNotes?: string|null,
 * }} data
 * @returns {Promise<boolean>}
 */
export async function updateSignLocation(locationId, data) {
    const result = await exec(`
        UPDATE dbo.sign_locations
        SET latitude       = @lat,
            longitude      = @lng,
            mount_type     = @mountType,
            front_bearing  = @frontBearing,
            marker_color   = @markerColor,
            location_notes = @locationNotes
        WHERE location_id = @locationId;
    `, (req) => {
        req.input('locationId', sql.Int, locationId);
        req.input('lat', sql.Decimal(10, 7), data.latitude);
        req.input('lng', sql.Decimal(10, 7), data.longitude);
        req.input('mountType', sql.NVarChar(20), data.mountType || null);
        req.input('frontBearing', sql.Decimal(5, 1), data.frontBearing ?? null);
        req.input('markerColor', sql.NVarChar(20), data.markerColor || null);
        req.input('locationNotes', sql.NVarChar(500), data.locationNotes || null);
    });
    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Delete a sign location. Cascade deletes its attachments and
 * any traffic-arrow links (via FK ON DELETE CASCADE).
 *
 * @param {number} locationId
 * @returns {Promise<boolean>}
 */
export async function deleteSignLocation(locationId) {
    const result = await exec(`
        DELETE FROM dbo.sign_locations WHERE location_id = @locationId;
    `, (req) => req.input('locationId', sql.Int, locationId));
    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Set the photo blob name and attribution on a sign location.
 *
 * @param {number} locationId
 * @param {string} blobName
 * @param {string|null} actorName
 * @returns {Promise<void>}
 */
/**
 * Set the photo (and optionally Street View camera state) on a location.
 *
 * When `svState` is provided (non-null object with panoId), the four
 * sv_ columns are updated to the given values.  When omitted or null,
 * existing sv_ values are preserved — so a manual photo upload does
 * not erase a previously saved Street View position.
 *
 * @param {number}  locationId
 * @param {string}  blobName
 * @param {string|null} actorName
 * @param {{ panoId: string, heading: number, pitch: number, fov: number }|null} [svState]
 * @returns {Promise<void>}
 */
export async function setSignLocationPhoto(locationId, blobName, actorName, svState) {
    const hasSv = !!(svState && svState.panoId);
    await exec(`
        UPDATE dbo.sign_locations
        SET photo_url      = @blobName,
            photo_taken_by = @actorName,
            photo_taken_at = SYSUTCDATETIME(),
            sv_pano_id     = CASE WHEN @hasSvState = 1 THEN @svPanoId  ELSE sv_pano_id END,
            sv_heading     = CASE WHEN @hasSvState = 1 THEN @svHeading ELSE sv_heading  END,
            sv_pitch       = CASE WHEN @hasSvState = 1 THEN @svPitch   ELSE sv_pitch    END,
            sv_fov         = CASE WHEN @hasSvState = 1 THEN @svFov     ELSE sv_fov      END
        WHERE location_id = @locationId;
    `, (req) => {
        req.input('locationId', sql.Int, locationId);
        req.input('blobName', sql.NVarChar(500), blobName);
        req.input('actorName', sql.NVarChar(100), actorName || null);
        req.input('hasSvState', sql.Bit, hasSv ? 1 : 0);
        req.input('svPanoId', sql.NVarChar(100), hasSv ? svState.panoId : null);
        req.input('svHeading', sql.Decimal(6, 2), hasSv ? Number(svState.heading) : null);
        req.input('svPitch', sql.Decimal(6, 2), hasSv ? Number(svState.pitch) : null);
        req.input('svFov', sql.Decimal(6, 2), hasSv ? Number(svState.fov) : null);
    });
}

/**
 * Clear the photo from a sign location.
 *
 * @param {number} locationId
 * @returns {Promise<void>}
 */
/**
 * Clear the photo and Street View state from a sign location.
 *
 * @param {number} locationId
 * @returns {Promise<void>}
 */
export async function clearSignLocationPhoto(locationId) {
    await exec(`
        UPDATE dbo.sign_locations
        SET photo_url      = NULL,
            photo_taken_by = NULL,
            photo_taken_at = NULL,
            sv_pano_id     = NULL,
            sv_heading     = NULL,
            sv_pitch       = NULL,
            sv_fov         = NULL
        WHERE location_id = @locationId;
    `, (req) => req.input('locationId', sql.Int, locationId));
}

// ═══════════════════════════════════════════════════════════════
//  SIGN ATTACHMENTS (signs mounted on a location)
// ═══════════════════════════════════════════════════════════════

/**
 * Attach a sign template to a location.
 *
 * @param {{
 *   locationId:      number,
 *   signId:          number,
 *   face?:           string|null,    'front', 'back', or null
 *   sortOrder?:      number,
 *   arrowDirection?: string|null,
 *   status?:         string,
 * }} data
 * @param {string} createdBy
 * @returns {Promise<number>} The new attachment_id.
 */
export async function createSignAttachment(data, createdBy) {
    const result = await exec(`
        INSERT INTO dbo.sign_attachments
            (location_id, sign_id, face, sort_order,
             arrow_direction, status, created_by)
        OUTPUT INSERTED.attachment_id
        VALUES
            (@locationId, @signId, @face, @sortOrder,
             @arrowDirection, @status, @createdBy);
    `, (req) => {
        req.input('locationId', sql.Int, data.locationId);
        req.input('signId', sql.Int, data.signId);
        req.input('face', sql.NVarChar(10), data.face || null);
        req.input('sortOrder', sql.Int, data.sortOrder ?? 0);
        req.input('arrowDirection', sql.NVarChar(20), data.arrowDirection || null);
        req.input('status', sql.NVarChar(20), data.status || 'planned');
        req.input('createdBy', sql.NVarChar(100), createdBy);
    });

    const id = result.recordset?.[0]?.attachment_id;
    if (!id) throw new Error('INSERT sign_attachments did not return attachment_id.');
    return id;
}

/**
 * Update an attachment's editable fields (face, arrow, sort order).
 *
 * @param {number} attachmentId
 * @param {{
 *   face?:           string|null,
 *   sortOrder?:      number,
 *   arrowDirection?: string|null,
 * }} data
 * @returns {Promise<boolean>}
 */
export async function updateSignAttachment(attachmentId, data) {
    const result = await exec(`
        UPDATE dbo.sign_attachments
        SET face            = @face,
            sort_order      = @sortOrder,
            arrow_direction = @arrowDirection
        WHERE attachment_id = @attachmentId;
    `, (req) => {
        req.input('attachmentId', sql.Int, attachmentId);
        req.input('face', sql.NVarChar(10), data.face || null);
        req.input('sortOrder', sql.Int, data.sortOrder ?? 0);
        req.input('arrowDirection', sql.NVarChar(20), data.arrowDirection || null);
    });
    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Update an attachment's status, setting audit fields as appropriate.
 *
 * @param {number} attachmentId
 * @param {'planned'|'installed'|'removed'} status
 * @param {string} editedBy
 * @returns {Promise<boolean>}
 */
export async function updateSignAttachmentStatus(attachmentId, status, editedBy) {
    let extraSets = '';
    if (status === 'installed') {
        extraSets = `, installed_by = @editedBy, installed_at = SYSUTCDATETIME(), removed_at = NULL`;
    } else if (status === 'removed') {
        extraSets = `, removed_at = SYSUTCDATETIME()`;
    } else {
        // planned — clear audit fields
        extraSets = `, installed_by = NULL, installed_at = NULL, removed_at = NULL`;
    }

    const result = await exec(`
        UPDATE dbo.sign_attachments
        SET status = @status ${extraSets}
        WHERE attachment_id = @attachmentId;
    `, (req) => {
        req.input('attachmentId', sql.Int, attachmentId);
        req.input('status', sql.NVarChar(20), status);
        req.input('editedBy', sql.NVarChar(100), editedBy);
    });
    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Remove a sign attachment from its location. The FK cascade also
 * deletes any traffic_arrow_signs links.
 *
 * @param {number} attachmentId
 * @returns {Promise<boolean>}
 */
export async function deleteSignAttachment(attachmentId) {
    const result = await exec(`
        DELETE FROM dbo.sign_attachments WHERE attachment_id = @attachmentId;
    `, (req) => req.input('attachmentId', sql.Int, attachmentId));
    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Reorder attachments on a location. Accepts an array of attachment_ids
 * in the desired order (top → bottom). Updates `sort_order` to match
 * the array index.
 *
 * @param {number} locationId
 * @param {number[]} orderedIds - Attachment IDs in desired display order.
 * @returns {Promise<void>}
 */
export async function reorderSignAttachments(locationId, orderedIds) {
    if (!orderedIds || orderedIds.length === 0) return;

    // Build a CASE expression so the reorder is a single UPDATE.
    const cases = orderedIds
        .map((_, i) => `WHEN @id${i} THEN ${i}`)
        .join(' ');
    const inList = orderedIds
        .map((_, i) => `@id${i}`)
        .join(', ');

    await exec(`
        UPDATE dbo.sign_attachments
        SET sort_order = CASE attachment_id ${cases} END
        WHERE location_id = @locationId
          AND attachment_id IN (${inList});
    `, (req) => {
        req.input('locationId', sql.Int, locationId);
        orderedIds.forEach((id, i) => {
            req.input(`id${i}`, sql.Int, id);
        });
    });
}
// ═══════════════════════════════════════════════════════════════
//  SIGN TRAFFIC ARROWS (directional road-surface markers)
// ═══════════════════════════════════════════════════════════════

/**
 * Fetch all traffic arrows with their linked attachment IDs.
 *
 * Each arrow includes a `links` array of attachment_id values
 * representing the signs a driver approaching from this direction
 * would see.
 *
 * @returns {Promise<Array<object>>}
 */
export async function getTrafficArrows() {
    const result = await exec(`
        SELECT
            a.arrow_id,
            a.latitude,
            a.longitude,
            a.bearing,
            a.label,
            a.color,
            a.sv_pano_id,
            a.sv_heading,
            a.sv_pitch,
            a.sv_fov,
            a.created_by,
            a.created_at,
            l.attachment_id
        FROM dbo.sign_traffic_arrows a
        LEFT JOIN dbo.sign_traffic_arrow_links l ON a.arrow_id = l.arrow_id
        ORDER BY a.arrow_id, l.link_id;
    `);

    const rows = result.recordset || [];
    /** @type {Map<number, object>} */
    const map = new Map();

    rows.forEach((r) => {
        if (!map.has(r.arrow_id)) {
            map.set(r.arrow_id, {
                arrow_id: r.arrow_id,
                latitude: r.latitude,
                longitude: r.longitude,
                bearing: r.bearing,
                label: r.label,
                color: r.color,
                sv_pano_id: r.sv_pano_id || null,
                sv_heading: r.sv_heading != null ? Number(r.sv_heading) : null,
                sv_pitch: r.sv_pitch != null ? Number(r.sv_pitch) : null,
                sv_fov: r.sv_fov != null ? Number(r.sv_fov) : null,
                created_by: r.created_by,
                created_at: r.created_at,
                links: [],
            });
        }
        if (r.attachment_id != null) {
            map.get(r.arrow_id).links.push(r.attachment_id);
        }
    });

    return Array.from(map.values());
}

/**
 * Create a new traffic arrow.
 *
 * @param {{
 *   latitude:  number,
 *   longitude: number,
 *   bearing:   number,
 *   label?:    string|null,
 *   color?:    string|null,
 * }} data
 * @param {string} createdBy
 * @returns {Promise<number>} The new arrow_id.
 */
export async function createTrafficArrow(data, createdBy) {
    const result = await exec(`
        INSERT INTO dbo.sign_traffic_arrows
            (latitude, longitude, bearing, label, color, created_by)
        OUTPUT INSERTED.arrow_id
        VALUES
            (@lat, @lng, @bearing, @label, @color, @createdBy);
    `, (req) => {
        req.input('lat', sql.Decimal(10, 7), data.latitude);
        req.input('lng', sql.Decimal(10, 7), data.longitude);
        req.input('bearing', sql.Decimal(5, 1), data.bearing);
        req.input('label', sql.NVarChar(100), data.label || null);
        req.input('color', sql.NVarChar(20), data.color || null);
        req.input('createdBy', sql.NVarChar(100), createdBy);
    });

    const id = result.recordset?.[0]?.arrow_id;
    if (!id) throw new Error('INSERT sign_traffic_arrows did not return arrow_id.');
    return id;
}

/**
 * Update a traffic arrow's position, bearing, label, and color.
 *
 * @param {number} arrowId
 * @param {{
 *   latitude:  number,
 *   longitude: number,
 *   bearing:   number,
 *   label?:    string|null,
 *   color?:    string|null,
 * }} data
 * @returns {Promise<boolean>}
 */
export async function updateTrafficArrow(arrowId, data) {
    const result = await exec(`
        UPDATE dbo.sign_traffic_arrows
        SET latitude  = @lat,
            longitude = @lng,
            bearing   = @bearing,
            label     = @label,
            color     = @color
        WHERE arrow_id = @arrowId;
    `, (req) => {
        req.input('arrowId', sql.Int, arrowId);
        req.input('lat', sql.Decimal(10, 7), data.latitude);
        req.input('lng', sql.Decimal(10, 7), data.longitude);
        req.input('bearing', sql.Decimal(5, 1), data.bearing);
        req.input('label', sql.NVarChar(100), data.label || null);
        req.input('color', sql.NVarChar(20), data.color || null);
    });
    return (result.rowsAffected?.[0] ?? 0) > 0;
}



/**
 * Delete a traffic arrow. Cascade deletes its links.
 *
 * @param {number} arrowId
 * @returns {Promise<boolean>}
 */
export async function deleteTrafficArrow(arrowId) {
    const result = await exec(`
        DELETE FROM dbo.sign_traffic_arrows WHERE arrow_id = @arrowId;
    `, (req) => req.input('arrowId', sql.Int, arrowId));
    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Link an attachment to a traffic arrow. Idempotent — the unique
 * constraint silently prevents duplicates via a MERGE.
 *
 * @param {number} arrowId
 * @param {number} attachmentId
 * @returns {Promise<number>} The link_id (new or existing).
 */
export async function createTrafficArrowLink(arrowId, attachmentId) {
    const result = await exec(`
        MERGE dbo.sign_traffic_arrow_links AS tgt
        USING (SELECT @arrowId AS arrow_id, @attachmentId AS attachment_id) AS src
        ON tgt.arrow_id = src.arrow_id AND tgt.attachment_id = src.attachment_id
        WHEN NOT MATCHED THEN
            INSERT (arrow_id, attachment_id)
            VALUES (src.arrow_id, src.attachment_id)
        OUTPUT INSERTED.link_id;
    `, (req) => {
        req.input('arrowId', sql.Int, arrowId);
        req.input('attachmentId', sql.Int, attachmentId);
    });

    const id = result.recordset?.[0]?.link_id;
    if (!id) {
        // MERGE matched — link already exists, fetch it
        const existing = await exec(`
            SELECT link_id FROM dbo.sign_traffic_arrow_links
            WHERE arrow_id = @arrowId AND attachment_id = @attachmentId;
        `, (req) => {
            req.input('arrowId', sql.Int, arrowId);
            req.input('attachmentId', sql.Int, attachmentId);
        });
        return existing.recordset?.[0]?.link_id ?? 0;
    }
    return id;
}

/**
 * Unlink an attachment from a traffic arrow.
 *
 * @param {number} arrowId
 * @param {number} attachmentId
 * @returns {Promise<boolean>}
 */
export async function deleteTrafficArrowLink(arrowId, attachmentId) {
    const result = await exec(
        `
        DELETE FROM dbo.sign_traffic_arrow_links
        WHERE arrow_id = @arrowId AND attachment_id = @attachmentId;
    `,
        (req) => {
            req.input("arrowId", sql.Int, arrowId);
            req.input("attachmentId", sql.Int, attachmentId);
        },
    );
    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Persist Street View camera state on a traffic arrow.
 *
 * Saves the panorama ID and camera angles so the view can be
 * restored the next time Street View is opened from this arrow.
 *
 * @param {number} arrowId
 * @param {{ panoId: string, heading: number, pitch: number, fov: number }} svState
 * @returns {Promise<void>}
 */
export async function setTrafficArrowSvState(arrowId, svState) {
    await exec(
        `
        UPDATE dbo.sign_traffic_arrows
        SET sv_pano_id = @svPanoId,
            sv_heading = @svHeading,
            sv_pitch   = @svPitch,
            sv_fov     = @svFov
        WHERE arrow_id = @arrowId;
    `,
        (req) => {
            req.input("arrowId", sql.Int, arrowId);
            req.input("svPanoId", sql.NVarChar(100), String(svState.panoId));
            req.input("svHeading", sql.Decimal(6, 2), Number(svState.heading));
            req.input("svPitch", sql.Decimal(6, 2), Number(svState.pitch));
            req.input("svFov", sql.Decimal(6, 2), Number(svState.fov));
        },
    );
}

// ═══════════════════════════════════════════════════════════════════
// TOURS
// ═══════════════════════════════════════════════════════════════════

/**
 * Returns all dismissed tour IDs for a volunteer.
 *
 * @param {number} volunteerId
 * @returns {Promise<string[]>}
 */
export async function getTourDismissals(volunteerId) {
    const result = await exec(
        `SELECT tour_id FROM dbo.volunteer_tour_dismissals
         WHERE volunteer_id = @volunteerId`,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
        }
    );
    return (result.recordset || []).map(r => r.tour_id);
}

/**
 * Dismisses a tour prompt for a volunteer (idempotent).
 *
 * @param {number} volunteerId
 * @param {string} tourId — tour key e.g. 'scheduler', or '_all' to disable all prompts
 * @returns {Promise<void>}
 */
export async function dismissTour(volunteerId, tourId) {
    await exec(
        `IF NOT EXISTS (
            SELECT 1 FROM dbo.volunteer_tour_dismissals
            WHERE volunteer_id = @volunteerId AND tour_id = @tourId
        )
        INSERT INTO dbo.volunteer_tour_dismissals (volunteer_id, tour_id)
        VALUES (@volunteerId, @tourId)`,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
            req.input('tourId', sql.NVarChar(50), tourId);
        }
    );
}

// ============================================================
// REPORTS — Graphical chart data
// ============================================================

/**
 * Return per-convention-day slot fill rate for a given year.
 *
 * For each convention day:
 *  - `total_needed`   = SUM of the role seats' Target (shift_role_slots,
 *                       leaders included) on every location of that day's
 *                       shifts (3.8.2; was schedule_assignments.volunteer_need).
 *  - `total_assigned` = COUNT of shift_slot_assignments rows for that day
 *                       (one row per volunteer-slot pair in the scheduler).
 *
 * Used by GET /api/reports/scheduling-coverage to feed the Scheduling Coverage
 * chart on the Reports page.
 *
 * @param {number} year - Convention year (e.g. 2026).
 * @returns {Promise<Array<{
 *   day_id:         number,
 *   day_label:      string,
 *   convention_date: string,
 *   total_needed:   number,
 *   total_assigned: number,
 * }>>}
 */
export async function getSchedulingCoverageSummary(year) {
    const result = await exec(
        `SELECT
             cd.id                                              AS day_id,
             cd.label                                           AS day_label,
             CONVERT(VARCHAR(10), cd.convention_date, 120)      AS convention_date,
             COALESCE(needed.total_needed, 0)                   AS total_needed,
             COALESCE(assigned.total_assigned, 0)               AS total_assigned
         FROM dbo.convention_days cd
         LEFT JOIN (
             SELECT   sess.convention_day_id,
                      SUM(rs.target_count) AS total_needed
             FROM     dbo.sessions             sess
             JOIN     dbo.shifts               sh  ON sh.session_id = sess.id
             JOIN     dbo.schedule_assignments sa  ON sa.shift_id   = sh.id
             JOIN     dbo.shift_role_slots     rs  ON rs.schedule_assignment_id = sa.id
             GROUP BY sess.convention_day_id
         ) needed   ON needed.convention_day_id   = cd.id
         LEFT JOIN (
             SELECT   convention_day_id,
                      COUNT(id)              AS total_assigned
             FROM     dbo.shift_slot_assignments
             GROUP BY convention_day_id
         ) assigned ON assigned.convention_day_id = cd.id
         WHERE  cd.year = @year
         ORDER  BY cd.convention_date;`,
        (req) => {
            req.input('year', sql.Int, year);
        },
    );

    return (result.recordset || []).map((r) => ({
        day_id: r.day_id,
        day_label: r.day_label || '',
        convention_date: r.convention_date || null,
        total_needed: Number(r.total_needed) || 0,
        total_assigned: Number(r.total_assigned) || 0,
    }));
}

/**
 * Return per-convention-day attendance summary for a given year.
 *
 * Aggregates shift-level invitation and attendance data up to the day level.
 * Follows the same per-shift counting logic as getAttendanceReportForDay but
 * spans all shifts in all days of the year in a single query.
 *
 * Counts are shift-invitation-slot based, not unique-volunteer based — a
 * volunteer assigned to two shifts on the same day contributes two rows to
 * both invited_count and attended_count, matching the detailed report view.
 *
 * Fields returned per day:
 *  - `total_invited`   = SUM of distinct invited volunteers per shift across the day.
 *  - `total_attended`  = SUM of invited volunteers who have an attended=1 record.
 *  - `total_no_show`   = Invited but not attended and not declined.
 *
 * Used by GET /api/reports/attendance-overview to feed the Attendance chart
 * on the Reports page.
 *
 * @param {number} year - Convention year (e.g. 2026).
 * @returns {Promise<Array<{
 *   day_id:          number,
 *   day_label:       string,
 *   convention_date: string,
 *   total_invited:   number,
 *   total_attended:  number,
 *   total_no_show:   number,
 * }>>}
 */
export async function getAttendanceSummary(year) {
    const result = await exec(
        `SELECT
             cd.id                                         AS day_id,
             cd.label                                      AS day_label,
             CONVERT(VARCHAR(10), cd.convention_date, 120) AS convention_date,
             COALESCE(SUM(sh_agg.invited_count),  0)       AS total_invited,
             COALESCE(SUM(sh_agg.attended_count), 0)       AS total_attended,
             COALESCE(SUM(sh_agg.no_show_count),  0)       AS total_no_show
         FROM dbo.convention_days cd
         LEFT JOIN (
             SELECT
                 se.convention_day_id,
                 COUNT(DISTINCT i.volunteer_id)                           AS invited_count,
                 COUNT(DISTINCT CASE WHEN a.attended = 1
                                     THEN a.volunteer_id END)            AS attended_count,
                 COUNT(DISTINCT CASE
                     WHEN i.volunteer_id IS NOT NULL
                      AND COALESCE(a.attended, 0)  = 0
                      AND COALESCE(i.response, '') <> 'no'
                     THEN i.volunteer_id END)                            AS no_show_count
             FROM dbo.shifts sh
             INNER JOIN dbo.sessions      se
                 ON  se.id = sh.session_id
             INNER JOIN dbo.convention_days cd2
                 ON  cd2.id   = se.convention_day_id
                 AND cd2.year = @year
             LEFT JOIN dbo.invitations i
                 ON  i.shift_id = sh.id
                 AND i.revoked  = 0
             LEFT JOIN dbo.attendance a
                 ON  a.shift_id     = sh.id
                 AND a.volunteer_id = i.volunteer_id
             GROUP BY se.convention_day_id
         ) sh_agg ON sh_agg.convention_day_id = cd.id
         WHERE cd.year = @year
         GROUP BY cd.id, cd.label, cd.convention_date
         ORDER BY cd.convention_date;`,
        (req) => {
            req.input('year', sql.Int, year);
        },
    );

    return (result.recordset || []).map((r) => ({
        day_id: r.day_id,
        day_label: r.day_label || '',
        convention_date: r.convention_date || null,
        total_invited: Number(r.total_invited) || 0,
        total_attended: Number(r.total_attended) || 0,
        total_no_show: Number(r.total_no_show) || 0,
    }));
}

/**
 * Fetch demographic data for the volunteers active in a convention year.
 *
 * Returns one row per volunteer with computed age (null when dobirth is null),
 * gender, and all spiritual privilege flags. Aggregation (age bins, privilege
 * counts, gender split) is done client-side in reportsCharts.js so the server
 * stays thin and the UI can re-aggregate without another round-trip.
 *
 * 3.18.0:
 *  - Ages are counted as of the year's first convention day (today only if
 *    the year has no convention days yet), so each year shows how old people
 *    were at that convention and nobody ages during years they sat out.
 *  - A closed year reads its snapshot: people with
 *    volunteer_year_status.was_active = 1 in this department that year
 *    (deleted accounts left out). The active year is unchanged: completed
 *    profiles with active_current_year = 1. Privileges are today's profile.
 *
 * Used by GET /api/reports/demographics.
 *
 * @param {number} year - Convention year.
 * @returns {Promise<Array<{
 *   age:          number|null,
 *   gender:       string|null,
 *   elder:        boolean,
 *   min_serv:     boolean,
 *   aux_pioneer:  boolean,
 *   reg_pioneer:  boolean,
 *   spec_pioneer: boolean,
 *   sfs:          boolean,
 * }>>}
 */
export async function getVolunteerDemographics(year) {
    const result = await exec(
        `DECLARE @dept INT = CAST(SESSION_CONTEXT(N'department_id') AS INT);
         DECLARE @asOf DATE = COALESCE(
             (SELECT MIN(convention_date) FROM dbo.convention_days WHERE year = @year),
             CAST(GETDATE() AS DATE));
         DECLARE @closed BIT = IIF(EXISTS (
             SELECT 1 FROM dbo.convention_years WHERE year = @year AND status = N'closed'), 1, 0);

         SELECT
             CASE
                 WHEN dobirth IS NULL THEN NULL
                 ELSE DATEDIFF(YEAR, dobirth, @asOf) -
                      CASE
                          WHEN MONTH(dobirth) > MONTH(@asOf)
                            OR (MONTH(dobirth) = MONTH(@asOf)
                                AND DAY(dobirth) > DAY(@asOf))
                          THEN 1 ELSE 0
                      END
             END                              AS age,
             gender,
             CAST(elder       AS BIT)         AS elder,
             CAST(minServ     AS BIT)         AS min_serv,
             CAST(auxPioneer  AS BIT)         AS aux_pioneer,
             CAST(regPioneer  AS BIT)         AS reg_pioneer,
             CAST(specPioneer AS BIT)         AS spec_pioneer,
             CAST(sfs         AS BIT)         AS sfs
         FROM dbo.volunteer_in v
         WHERE (@closed = 0
                AND v.registration_status = 'completed'
                AND EXISTS (SELECT 1 FROM dbo.department_members m
                            WHERE m.volunteer_id = v.id AND m.department_id = @dept
                              AND m.active_current_year = 1))
            OR (@closed = 1
                AND v.registration_status <> 'deleted'
                AND EXISTS (SELECT 1 FROM dbo.volunteer_year_status ys
                            WHERE ys.volunteer_id = v.id AND ys.year = @year
                              AND ys.department_id = @dept AND ys.was_active = 1))
         ORDER BY v.lastName;`,
        (req) => { req.input('year', sql.Int, year); },
    );

    return (result.recordset || []).map((r) => ({
        age: r.age != null ? Number(r.age) : null,
        gender: r.gender || null,
        elder: !!r.elder,
        min_serv: !!r.min_serv,
        aux_pioneer: !!r.aux_pioneer,
        reg_pioneer: !!r.reg_pioneer,
        spec_pioneer: !!r.spec_pioneer,
        sfs: !!r.sfs,
    }));
}

/**
 * Return crew staffing summary for a given year, one entry per active crew
 * of the department (3.3.0: crews and names from scheduler_categories,
 * membership from volunteer_crews):
 *   - roster_count: active-this-year members on the crew.
 *   - scheduled_count: distinct volunteers placed on at least one of the
 *     crew's shifts in the year's convention days.
 *
 * Ordered by roster size descending so the chart renders largest crews first.
 *
 * 3.18.0: a closed year reads its snapshot — roster = that year's crews
 * (volunteer_year_crews) of people active that year
 * (volunteer_year_status.was_active = 1); crews listed = those with members
 * or shifts that year, inactive crews included.
 *
 * Used by GET /api/reports/crew-staffing.
 *
 * @param {number} year
 * @returns {Promise<Array<{
 *   department:       string,       the crew's key (dept_key)
 *   label:            string,       the crew's name
 *   color:            string|null,
 *   roster_count:     number,
 *   scheduled_count:  number,
 * }>>}
 */
export async function getCrewStaffingSummary(year) {
    const result = await exec(
        `DECLARE @dept INT = CAST(SESSION_CONTEXT(N'department_id') AS INT);
         DECLARE @closed BIT = IIF(EXISTS (
             SELECT 1 FROM dbo.convention_years WHERE year = @year AND status = N'closed'), 1, 0);

         SELECT
             sc.dept_key,
             sc.name,
             sc.color,
             CASE WHEN @closed = 1 THEN
                 (SELECT COUNT(*)
                  FROM dbo.volunteer_year_crews yc
                  JOIN dbo.volunteer_year_status ys
                    ON ys.volunteer_id = yc.volunteer_id AND ys.year = yc.year
                   AND ys.department_id = yc.department_id
                  WHERE yc.category_id = sc.id
                    AND yc.year = @year
                    AND ys.was_active = 1)
             ELSE
                 (SELECT COUNT(*)
                  FROM dbo.volunteer_crews vc
                  JOIN dbo.volunteer_in v ON v.id = vc.volunteer_id
                  JOIN dbo.department_members m
                    ON m.volunteer_id = v.id AND m.department_id = sc.department_id
                  WHERE vc.category_id = sc.id
                    AND m.active_current_year = 1
                    AND v.registration_status NOT IN ('deleted', 'archived', 'draft'))
             END AS roster_count,
             (SELECT COUNT(DISTINCT ssa.volunteer_id)
              FROM dbo.shift_slot_assignments ssa
              JOIN dbo.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
              JOIN dbo.shifts               sh ON sh.id = sa.shift_id
              JOIN dbo.sessions             se ON se.id = sh.session_id
              JOIN dbo.convention_days      cd ON cd.id = se.convention_day_id
              WHERE sh.category_id = sc.id
                AND cd.year = @year) AS scheduled_count
         FROM dbo.scheduler_categories sc
         WHERE sc.department_id = @dept
           AND ((@closed = 0 AND sc.active = 1)
             OR (@closed = 1
                 AND (EXISTS (SELECT 1 FROM dbo.volunteer_year_crews yc
                              WHERE yc.category_id = sc.id AND yc.year = @year)
                   OR EXISTS (SELECT 1
                              FROM dbo.shifts sh
                              JOIN dbo.sessions se        ON se.id = sh.session_id
                              JOIN dbo.convention_days cd ON cd.id = se.convention_day_id
                              WHERE sh.category_id = sc.id AND cd.year = @year))))
         ORDER BY sc.sort_order, sc.name;`,
        (req) => { req.input('year', sql.Int, year); },
    );

    return (result.recordset || [])
        .map((r) => ({
            department: r.dept_key,
            label: r.name,
            color: r.color || null,
            roster_count: Number(r.roster_count) || 0,
            scheduled_count: Number(r.scheduled_count) || 0,
        }))
        .sort((a, b) => b.roster_count - a.roster_count);
}

/**
 * Return per-crew staffing health for a single convention day.
 *
 * For each department that has shifts on that day, computes:
 *  - volunteer_need: SUM of the role seats' Target (shift_role_slots,
 *    leaders included) on the locations of this crew's shifts on this day
 *    (3.8.2; was schedule_assignments.volunteer_need).
 *  - scheduled:  COUNT DISTINCT volunteers in shift_slot_assignments
 *    for this day + department.
 *  - attended:   COUNT DISTINCT volunteers with attendance.attended = 1
 *    for this day + department.
 *  - gap:        volunteer_need − attended (positive = short, negative = over)
 *
 * Correlated subqueries are used for each count to avoid row-multiplication
 * from multi-assignment shifts.
 *
 * Used by GET /api/reports/day-staffing.
 *
 * @param {number} dayId - convention_days.id
 * @returns {Promise<Array<{
 *   department:     string,
 *   label:          string,
 *   volunteer_need: number,
 *   scheduled:      number,
 *   attended:       number,
 *   gap:            number,
 * }>>}
 */
export async function getDayStaffingReport(dayId) {


    const result = await exec(
        `SELECT
             sc.dept_key,
             sc.name AS dept_name,
             -- Seats wanted on this shift: every location's role Targets
             COALESCE((
                 SELECT SUM(rs.target_count)
                 FROM   dbo.schedule_assignments sa
                 JOIN   dbo.shift_role_slots     rs ON rs.schedule_assignment_id = sa.id
                 WHERE  sa.shift_id = sh.id
             ), 0)                                              AS volunteer_need,
             -- Distinct volunteers scheduled into any slot for this shift/day
             (
                 SELECT COUNT(DISTINCT ssa.volunteer_id)
                 FROM   dbo.shift_slot_assignments ssa
                 JOIN   dbo.schedule_assignments   sa2
                        ON sa2.id = ssa.schedule_assignment_id
                 WHERE  sa2.shift_id           = sh.id
                   AND  ssa.convention_day_id  = @dayId
             )                                                  AS scheduled,
             -- Distinct volunteers who attended this shift on this day
             (
                 SELECT COUNT(DISTINCT a.volunteer_id)
                 FROM   dbo.attendance a
                 WHERE  a.shift_id          = sh.id
                   AND  a.convention_day_id = @dayId
                   AND  a.attended          = 1
             )                                                  AS attended
         FROM dbo.shifts   sh
         JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
         JOIN dbo.sessions se ON se.id = sh.session_id
         WHERE se.convention_day_id = @dayId
           AND sh.category_id       IS NOT NULL
         ORDER BY sc.sort_order, sh.start_time;`,
        (req) => { req.input('dayId', sql.Int, dayId); },
    );

    const rows = result.recordset || [];

    // Aggregate shift-level rows up to department-level totals
    /** @type {Map<string, { volunteer_need:number, scheduled:number, attended:number }>} */
    const deptMap = new Map();

    for (const r of rows) {
        const key = r.dept_key;
        if (!deptMap.has(key)) {
            deptMap.set(key, { name: r.dept_name || key, volunteer_need: 0, scheduled: 0, attended: 0 });
        }
        const d = deptMap.get(key);
        d.volunteer_need += Number(r.volunteer_need) || 0;
        d.scheduled += Number(r.scheduled) || 0;
        d.attended += Number(r.attended) || 0;
    }

    return Array.from(deptMap.entries()).map(([k, d]) => ({
        department: k,
        label: d.name,
        volunteer_need: d.volunteer_need,
        scheduled: d.scheduled,
        attended: d.attended,
        gap: d.volunteer_need - d.attended,
    }));
}

// ═══════════════════════════════════════════════════════════════════
// NOTES REPORT
// ═══════════════════════════════════════════════════════════════════

/**
 * Returns volunteers who have a non-null, non-empty intake note.
 * Includes aggregated read history, action item count, and dismissal state.
 * 3.21.1: only notes written or changed since the active convention year
 * started (convention_years.started_at) — each year starts empty; older
 * notes stay saved but out of view.
 *
 * @param {{ includeDismissed?: boolean }} [opts]
 * @returns {Promise<Array<{
 *   id:                  number,
 *   first_name:          string,
 *   last_name:           string,
 *   notes:               string,
 *   action_count:        number,
 *   note_dismissed:      boolean,
 *   note_dismissed_at:   string|null,
 *   note_dismissed_by:   number|null,
 *   dismisser:           string|null,
 *   reads:               Array<{ read_by: number, reader_name: string, read_at: string }>,
 * }>>}
 */
export async function getNotesReportVolunteers({ includeDismissed = false } = {}) {
    const result = await exec(
        `SELECT
            v.id,
            v.firstName,
            v.lastName,
            n.note                                       AS notes,
            n.note_dismissed                             AS note_dismissed,
            CONVERT(NVARCHAR(30), n.note_dismissed_at, 127) + N'Z'  AS note_dismissed_at,
            n.note_dismissed_by,
            CASE WHEN n.note_dismissed_by IS NULL THEN NULL
                 ELSE ISNULL(dm.firstName + ' ' + dm.lastName, N'(another department)') END AS dismisser,
            ISNULL(ac.action_count, 0)                   AS action_count,
            ISNULL(rds.reads_json, '[]')                 AS reads_json
         FROM dbo.volunteer_in v
         JOIN dbo.volunteer_notes n
           ON n.volunteer_id = v.id AND n.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
         LEFT JOIN dbo.volunteer_in dm ON dm.id = n.note_dismissed_by
         LEFT JOIN (
             SELECT volunteer_id, COUNT(*) AS action_count
             FROM   dbo.volunteer_actions
             WHERE  source_type = 'intake_note'
               AND  department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
               AND  created_at >= COALESCE((SELECT TOP 1 cy.started_at FROM dbo.convention_years cy WHERE cy.status = N'active' ORDER BY cy.year DESC), '19000101')
             GROUP  BY volunteer_id
         ) ac ON ac.volunteer_id = v.id
         LEFT JOIN (
             SELECT
                 nr.volunteer_id,
                 '[' + STRING_AGG(
                     '{"read_by":' + CAST(nr.read_by AS NVARCHAR) +
                     ',"reader_name":"' + REPLACE(ISNULL(r.firstName + ' ' + r.lastName, N'(another department)'), '"', '') + '"' +
                     ',"read_at":"' + CONVERT(NVARCHAR(30), nr.read_at, 127) + 'Z"' +
                     '}',
                     ','
                 ) + ']' AS reads_json
             FROM   dbo.volunteer_note_reads nr
             LEFT JOIN dbo.volunteer_in r ON r.id = nr.read_by
             WHERE  nr.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
             GROUP  BY nr.volunteer_id
         ) rds ON rds.volunteer_id = v.id
         WHERE n.note IS NOT NULL
           AND LTRIM(RTRIM(n.note)) != ''
           AND n.note_dismissed = @includeDismissed
           AND n.updated_at >= COALESCE((SELECT TOP 1 cy.started_at FROM dbo.convention_years cy WHERE cy.status = N'active' ORDER BY cy.year DESC), '19000101')
         ORDER BY v.lastName, v.firstName`,
        (req) => {
            req.input('includeDismissed', sql.Bit, includeDismissed ? 1 : 0);
        }
    );

    return (result.recordset || []).map((row) => ({
        id: row.id,
        first_name: row.firstName,
        last_name: row.lastName,
        notes: row.notes,
        action_count: row.action_count,
        note_dismissed: !!row.note_dismissed,
        note_dismissed_at: row.note_dismissed_at,
        note_dismissed_by: row.note_dismissed_by,
        dismisser: row.dismisser,
        reads: JSON.parse(row.reads_json || '[]'),
    }));
}

/**
 * Returns note data for a single volunteer — note text, read history,
 * and linked action items. Used by the scheduler note panel.
 *
 * @param {number} volunteerId
 * @returns {Promise<{
 *   id:       number,
 *   first_name: string,
 *   last_name:  string,
 *   notes:    string|null,
 *   reads:    Array<{ read_by: number, reader_name: string, read_at: string }>,
 *   actions:  Array<{ id: number, solution_found: boolean|null, solution: string|null, completed: boolean|null, creator: string, created_at: string }>,
 * }|null>}
 */
export async function getVolunteerNoteById(volunteerId) {
    const [volRes, actRes] = await Promise.all([
        exec(
            `SELECT
                v.id,
                v.firstName,
                v.lastName,
                n.note AS notes,
                ISNULL(rds.reads_json, '[]') AS reads_json
             FROM dbo.volunteer_in v
             LEFT JOIN dbo.volunteer_notes n
               ON n.volunteer_id = v.id AND n.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
             LEFT JOIN (
                 SELECT
                     nr.volunteer_id,
                     '[' + STRING_AGG(
                         '{"read_by":' + CAST(nr.read_by AS NVARCHAR) +
                         ',"reader_name":"' + REPLACE(ISNULL(r.firstName + ' ' + r.lastName, N'(another department)'), '"', '') + '"' +
                         ',"read_at":"' + CONVERT(NVARCHAR(30), nr.read_at, 127) + 'Z"' +
                         '}',
                         ','
                     ) + ']' AS reads_json
                 FROM   dbo.volunteer_note_reads nr
                 LEFT JOIN dbo.volunteer_in r ON r.id = nr.read_by
                 WHERE  nr.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
                 GROUP  BY nr.volunteer_id
             ) rds ON rds.volunteer_id = v.id
             WHERE v.id = @volunteerId`,
            (req) => { req.input('volunteerId', sql.Int, volunteerId); }
        ),
        exec(
            `SELECT
                a.id,
                a.solution_found,
                a.solution,
                a.completed,
                CONVERT(NVARCHAR(30), a.created_at, 127) + N'Z' AS created_at,
                cr.firstName + ' ' + cr.lastName     AS creator
             FROM      dbo.volunteer_actions a
             LEFT JOIN dbo.volunteer_in      cr ON cr.id = a.created_by
             WHERE a.volunteer_id  = @volunteerId
               AND a.source_type   = 'intake_note'
               AND a.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
             ORDER BY a.created_at DESC`,
            (req) => { req.input('volunteerId', sql.Int, volunteerId); }
        ),
    ]);

    const row = volRes.recordset?.[0];
    if (!row) return null;

    return {
        id: row.id,
        first_name: row.firstName,
        last_name: row.lastName,
        notes: row.notes,
        reads: JSON.parse(row.reads_json || '[]'),
        actions: (actRes.recordset || []).map((a) => ({
            id: a.id,
            solution_found: a.solution_found,
            solution: a.solution,
            completed: a.completed,
            created_at: a.created_at,
            creator: a.creator,
        })),
    };
}

/**
 * Records that an overseer has read a volunteer's intake note.
 * Upserts on (volunteer_id, read_by) — re-reading updates read_at.
 *
 * @param {number} volunteerId
 * @param {number} readBy
 * @returns {Promise<void>}
 */
export async function recordNoteRead(volunteerId, readBy) {
    await exec(
        `MERGE dbo.volunteer_note_reads AS target
         USING (VALUES (@volunteerId, @readBy, CAST(SESSION_CONTEXT(N'department_id') AS INT)))
             AS source (volunteer_id, read_by, department_id)
         ON target.volunteer_id = source.volunteer_id
            AND target.read_by  = source.read_by
            AND target.department_id = source.department_id
         WHEN MATCHED THEN
             UPDATE SET read_at = GETUTCDATE()
         WHEN NOT MATCHED THEN
             INSERT (volunteer_id, read_by, read_at)
             VALUES (@volunteerId, @readBy, GETUTCDATE());`,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
            req.input('readBy', sql.Int, readBy);
        }
    );
}

/**
 * Creates a new action item linked to a volunteer.
 *
 * @param {{ volunteerId: number, sourceType: string, sourceId?: number|null, createdBy: number }} params
 * @returns {Promise<number>} The new action's ID.
 */
export async function createVolunteerAction({ volunteerId, sourceType, sourceId = null, createdBy }) {
    const result = await exec(
        `INSERT INTO dbo.volunteer_actions
             (volunteer_id, source_type, source_id, created_by)
         OUTPUT INSERTED.id
         VALUES (@volunteerId, @sourceType, @sourceId, @createdBy)`,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
            req.input('sourceType', sql.NVarChar(50), sourceType);
            req.input('sourceId', sql.Int, sourceId);
            req.input('createdBy', sql.Int, createdBy);
        }
    );
    return result.recordset[0].id;
}

/**
 * Returns all action items for the Notes Report, joined to volunteer and actor names.
 * 3.21.1: only actions created since the active convention year started.
 *
 * @param {{ sourceType?: string }} [opts]
 * @returns {Promise<Array>}
 */
export async function getVolunteerActions({ sourceType = 'intake_note', includeAllSources = false } = {}) {
    const result = await exec(
        `SELECT
            a.id,
            a.volunteer_id,
            v.firstName + ' ' + v.lastName           AS volunteer_name,
            CASE
                WHEN a.source_type = 'inbound_sms' AND m.raw_body IS NOT NULL
                THEN m.raw_body
                ELSE vn.note
            END                                       AS notes,
            a.source_type,
            a.solution_found,
            a.solution,
            CONVERT(NVARCHAR(30), a.solution_found_at, 127) + N'Z' AS solution_found_at,
            a.solution_found_by,
            sf.firstName + ' ' + sf.lastName          AS solution_founder,
            a.completed,
            CONVERT(NVARCHAR(30), a.completed_at, 127) + N'Z'      AS completed_at,
            a.completed_by,
            cb.firstName + ' ' + cb.lastName          AS completer,
            CONVERT(NVARCHAR(30), a.created_at, 127) + N'Z'        AS created_at,
            a.created_by,
            cr.firstName + ' ' + cr.lastName          AS creator
         FROM      dbo.volunteer_actions  a
         JOIN      dbo.volunteer_in       v  ON v.id  = a.volunteer_id
         LEFT JOIN dbo.volunteer_in       sf ON sf.id = a.solution_found_by
         LEFT JOIN dbo.volunteer_in       cb ON cb.id = a.completed_by
         LEFT JOIN dbo.volunteer_in       cr ON cr.id = a.created_by
         LEFT JOIN dbo.inbound_sms_messages m ON m.id = a.source_id
                                              AND a.source_type = 'inbound_sms'
         LEFT JOIN dbo.volunteer_notes    vn ON vn.volunteer_id  = a.volunteer_id
                                              AND vn.department_id = a.department_id
         WHERE a.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
           AND (
             @includeAllSources = 1
                 AND a.source_type IN ('intake_note', 'inbound_sms')
             OR
             @includeAllSources = 0
                 AND a.source_type = @sourceType
           )
           AND a.created_at >= COALESCE((SELECT TOP 1 cy.started_at FROM dbo.convention_years cy WHERE cy.status = N'active' ORDER BY cy.year DESC), '19000101')
         ORDER BY a.created_at DESC`,
        (req) => {
            req.input('sourceType', sql.NVarChar(50), sourceType);
            req.input('includeAllSources', sql.Bit, includeAllSources ? 1 : 0);
        }
    );

    return (result.recordset || []).map(row => ({
        id: row.id,
        volunteer_id: row.volunteer_id,
        volunteer_name: row.volunteer_name,
        notes: row.notes,
        source_type: row.source_type,
        solution_found: row.solution_found,
        solution: row.solution,
        solution_found_at: row.solution_found_at,
        solution_found_by: row.solution_found_by,
        solution_founder: row.solution_founder,
        completed: row.completed,
        completed_at: row.completed_at,
        completed_by: row.completed_by,
        completer: row.completer,
        created_at: row.created_at,
        created_by: row.created_by,
        creator: row.creator,
    }));
}

/**
 * Sets solution_found and optional solution text on an action item.
 *
 * @param {number} actionId
 * @param {{ solutionFound: boolean|null, solution?: string|null }} data
 * @param {number} updatedBy
 * @returns {Promise<void>}
 */
export async function updateActionSolution(actionId, { solutionFound, solution = null }, updatedBy) {
    await exec(
        `UPDATE dbo.volunteer_actions
         SET    solution_found    = @solutionFound,
                solution          = @solution,
                solution_found_at = CASE WHEN @solutionFound IS NOT NULL THEN GETUTCDATE() ELSE NULL END,
                solution_found_by = CASE WHEN @solutionFound IS NOT NULL THEN @updatedBy    ELSE NULL END
         WHERE  id = @actionId`,
        (req) => {
            req.input('actionId', sql.Int, actionId);
            req.input('solutionFound', sql.Bit, solutionFound);
            req.input('solution', sql.NVarChar(sql.MAX), solution);
            req.input('updatedBy', sql.Int, updatedBy);
        }
    );
}

/**
 * Marks an action item as completed.
 *
 * @param {number} actionId
 * @param {number} completedBy
 * @returns {Promise<void>}
 */
export async function completeAction(actionId, completedBy) {
    await exec(
        `UPDATE dbo.volunteer_actions
         SET    completed    = 1,
                completed_at = GETUTCDATE(),
                completed_by = @completedBy
         WHERE  id = @actionId`,
        (req) => {
            req.input('actionId', sql.Int, actionId);
            req.input('completedBy', sql.Int, completedBy);
        }
    );
}

/**
 * Deletes a volunteer action item by ID.
 *
 * @param {number} actionId
 * @returns {Promise<void>}
 */
export async function deleteVolunteerAction(actionId) {
    await exec(
        `DELETE FROM dbo.volunteer_actions WHERE id = @actionId`,
        (req) => {
            req.input('actionId', sql.Int, actionId);
        }
    );
}

/**
 * Team-level dismissal of a volunteer's intake note. Leaves updated_at
 * alone: it says when the note was last written, which decides the year the
 * note belongs to (3.31.2).
 *
 * @param {number} volunteerId
 * @param {number} dismissedBy
 * @returns {Promise<void>}
 */
export async function dismissNote(volunteerId, dismissedBy) {
    await exec(
        `UPDATE dbo.volunteer_notes
         SET    note_dismissed    = 1,
                note_dismissed_at = GETUTCDATE(),
                note_dismissed_by = @dismissedBy
         WHERE  volunteer_id  = @volunteerId
           AND  department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)`,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
            req.input('dismissedBy', sql.Int, dismissedBy);
        }
    );
}

/**
 * Restores a dismissed volunteer intake note to the active All Notes view.
 * Leaves updated_at alone, like dismissNote.
 *
 * @param {number} volunteerId
 * @returns {Promise<void>}
 */
export async function restoreNote(volunteerId) {
    await exec(
        `UPDATE dbo.volunteer_notes
         SET    note_dismissed    = 0,
                note_dismissed_at = NULL,
                note_dismissed_by = NULL
         WHERE  volunteer_id  = @volunteerId
           AND  department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)`,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
        }
    );
}

// ─── AI Note Analysis ────────────────────────────────────────────────────────

/**
 * Returns the most recent AI note analysis for a volunteer, or null if none exists.
 * JSON columns (action_items, suggested_blackouts, flags) are parsed before return.
 *
 * @param {number} volunteerId
 * @returns {Promise<{
 *   id:                  number,
 *   volunteer_id:        number,
 *   note_text_snapshot:  string,
 *   note_hash:           string,
 *   analyzed_at:         string,
 *   analyzed_by:         number,
 *   analyzer_name:       string,
 *   model:               string,
 *   prompt_tokens:       number|null,
 *   completion_tokens:   number|null,
 *   summary:             string|null,
 *   category:            string|null,
 *   action_items:        Array,
 *   suggested_blackouts: Array,
 *   flags:               Array,
 *   error:               string|null,
 * }|null>}
 */
export async function getVolunteerNoteAnalysis(volunteerId) {
    const result = await exec(
        `SELECT TOP 1
             a.id,
             a.volunteer_id,
             a.note_text_snapshot,
             a.note_hash,
             CONVERT(NVARCHAR(30), a.analyzed_at, 127) + N'Z'  AS analyzed_at,
             a.analyzed_by,
             v.firstName + ' ' + v.lastName          AS analyzer_name,
             a.model,
             a.prompt_tokens,
             a.completion_tokens,
             a.summary,
             a.category,
             a.action_items,
             a.suggested_blackouts,
             a.flags,
             a.error
         FROM      dbo.volunteer_note_analyses a
         LEFT JOIN dbo.volunteer_in            v ON v.id = a.analyzed_by
         WHERE  a.volunteer_id = @volunteerId
         ORDER BY a.analyzed_at DESC`,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
        }
    );

    const row = result.recordset?.[0];
    if (!row) return null;

    return {
        id: row.id,
        volunteer_id: row.volunteer_id,
        note_text_snapshot: row.note_text_snapshot,
        note_hash: row.note_hash,
        analyzed_at: row.analyzed_at,
        analyzed_by: row.analyzed_by,
        analyzer_name: row.analyzer_name,
        model: row.model,
        prompt_tokens: row.prompt_tokens,
        completion_tokens: row.completion_tokens,
        summary: row.summary,
        category: row.category,
        action_items: row.action_items ? JSON.parse(row.action_items) : [],
        suggested_blackouts: row.suggested_blackouts ? JSON.parse(row.suggested_blackouts) : [],
        flags: row.flags ? JSON.parse(row.flags) : [],
        error: row.error,
    };
}

/**
 * Returns the full analysis history for a volunteer, newest first.
 * Used by the analysis audit view on the Notes Report.
 *
 * @param {number} volunteerId
 * @returns {Promise<Array>}
 */
export async function getAllNoteAnalyses(volunteerId) {
    const result = await exec(
        `SELECT
             a.id,
             CONVERT(NVARCHAR(30), a.analyzed_at, 127) + N'Z'  AS analyzed_at,
             a.analyzed_by,
             v.firstName + ' ' + v.lastName          AS analyzer_name,
             a.model,
             a.prompt_tokens,
             a.completion_tokens,
             a.summary,
             a.category,
             a.action_items,
             a.suggested_blackouts,
             a.flags,
             a.error
         FROM      dbo.volunteer_note_analyses a
         LEFT JOIN dbo.volunteer_in            v ON v.id = a.analyzed_by
         WHERE  a.volunteer_id = @volunteerId
         ORDER BY a.analyzed_at DESC`,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
        }
    );

    return (result.recordset || []).map((row) => ({
        id: row.id,
        analyzed_at: row.analyzed_at,
        analyzed_by: row.analyzed_by,
        analyzer_name: row.analyzer_name,
        model: row.model,
        prompt_tokens: row.prompt_tokens,
        completion_tokens: row.completion_tokens,
        summary: row.summary,
        category: row.category,
        action_items: row.action_items ? JSON.parse(row.action_items) : [],
        suggested_blackouts: row.suggested_blackouts ? JSON.parse(row.suggested_blackouts) : [],
        flags: row.flags ? JSON.parse(row.flags) : [],
        error: row.error,
    }));
}

/**
 * Inserts a new AI note analysis record and returns the new row's ID.
 * JSON array fields (actionItems, suggestedBlackouts, flags) are serialized before storage.
 *
 * @param {{
 *   volunteerId:         number,
 *   noteTextSnapshot:    string,
 *   noteHash:            string,
 *   analyzedBy:          number,
 *   model:               string,
 *   promptTokens?:       number|null,
 *   completionTokens?:   number|null,
 *   summary?:            string|null,
 *   category?:           string|null,
 *   actionItems?:        Array|null,
 *   suggestedBlackouts?: Array|null,
 *   flags?:              Array|null,
 *   rawResponse?:        string|null,
 *   error?:              string|null,
 * }} data
 * @returns {Promise<number>} The new analysis record's ID.
 */
export async function insertNoteAnalysis(data) {
    const {
        volunteerId,
        noteTextSnapshot,
        noteHash,
        analyzedBy,
        model,
        promptTokens = null,
        completionTokens = null,
        summary = null,
        category = null,
        actionItems = null,
        suggestedBlackouts = null,
        flags = null,
        rawResponse = null,
        error = null,
    } = data;

    const result = await exec(
        `INSERT INTO dbo.volunteer_note_analyses
             (volunteer_id, note_text_snapshot, note_hash, analyzed_by, model,
              prompt_tokens, completion_tokens, summary, category,
              action_items, suggested_blackouts, flags, raw_response, error)
         OUTPUT INSERTED.id
         VALUES
             (@volunteerId, @noteTextSnapshot, @noteHash, @analyzedBy, @model,
              @promptTokens, @completionTokens, @summary, @category,
              @actionItems, @suggestedBlackouts, @flags, @rawResponse, @error)`,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
            req.input('noteTextSnapshot', sql.NVarChar(sql.MAX), noteTextSnapshot);
            req.input('noteHash', sql.NVarChar(64), noteHash);
            req.input('analyzedBy', sql.Int, analyzedBy);
            req.input('model', sql.NVarChar(100), model);
            req.input('promptTokens', sql.Int, promptTokens);
            req.input('completionTokens', sql.Int, completionTokens);
            req.input('summary', sql.NVarChar(sql.MAX), summary);
            req.input('category', sql.NVarChar(50), category);
            req.input('actionItems', sql.NVarChar(sql.MAX), actionItems ? JSON.stringify(actionItems) : null);
            req.input('suggestedBlackouts', sql.NVarChar(sql.MAX), suggestedBlackouts ? JSON.stringify(suggestedBlackouts) : null);
            req.input('flags', sql.NVarChar(sql.MAX), flags ? JSON.stringify(flags) : null);
            req.input('rawResponse', sql.NVarChar(sql.MAX), rawResponse);
            req.input('error', sql.NVarChar(sql.MAX), error);
        }
    );

    return result.recordset[0].id;
}

/**
 * Inserts an AI-generated action item into volunteer_actions.
 * Sets source_type='ai_analysis' and source_id to the originating analysis row.
 * solution_found is set to 1 immediately since the AI has already provided the
 * recommended action; completed remains null pending overseer follow-through.
 *
 * @param {number} volunteerId
 * @param {string} solution    - The AI-recommended action description.
 * @param {number} analysisId  - FK to volunteer_note_analyses.id.
 * @param {number} createdBy
 * @returns {Promise<number>} The new volunteer_actions row's ID.
 */
export async function insertAiActionItem(volunteerId, solution, analysisId, createdBy) {
    const result = await exec(
        `INSERT INTO dbo.volunteer_actions
             (volunteer_id, source_type, source_id, solution_found, solution,
              solution_found_at, solution_found_by, created_by)
         OUTPUT INSERTED.id
         VALUES
             (@volunteerId, 'ai_analysis', @analysisId, 1, @solution,
              GETUTCDATE(), @createdBy, @createdBy)`,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
            req.input('analysisId', sql.Int, analysisId);
            req.input('solution', sql.NVarChar(sql.MAX), solution);
            req.input('createdBy', sql.Int, createdBy);
        }
    );

    return result.recordset[0].id;
}

/**
 * Returns volunteers whose notes have not yet been analyzed, or whose note text
 * has changed since the most recent analysis (stale). Filters match the Notes
 * Report: non-empty notes only, deleted volunteers excluded.
 * Hash comparison uses SHA2_256 via HASHBYTES to detect staleness server-side.
 *
 * @returns {Promise<Array<{
 *   id:                 number,
 *   first_name:         string,
 *   last_name:          string,
 *   notes:              string,
 *   current_hash:       string,
 *   last_analyzed_hash: string|null,
 *   is_stale:           boolean,
 * }>>}
 */
export async function getVolunteersWithUnanalyzedNotes() {
    const result = await exec(
        `WITH latest_analysis AS (
             SELECT
                 volunteer_id,
                 note_hash,
                 ROW_NUMBER() OVER (PARTITION BY volunteer_id ORDER BY analyzed_at DESC) AS rn
             FROM dbo.volunteer_note_analyses
             WHERE department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
         )
         SELECT
             v.id,
             v.firstName,
             v.lastName,
             n.note AS notes,
             LOWER(CONVERT(NVARCHAR(64), HASHBYTES('SHA2_256', CAST(n.note AS NVARCHAR(MAX))), 2)) AS current_hash,
             la.note_hash AS last_analyzed_hash
         FROM      dbo.volunteer_in  v
         JOIN      dbo.volunteer_notes n
           ON      n.volunteer_id = v.id AND n.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
         LEFT JOIN latest_analysis   la ON la.volunteer_id = v.id AND la.rn = 1
         WHERE n.note IS NOT NULL
           AND LTRIM(RTRIM(n.note)) != ''
           AND (
               la.volunteer_id IS NULL
               OR LOWER(CONVERT(NVARCHAR(64), HASHBYTES('SHA2_256', CAST(n.note AS NVARCHAR(MAX))), 2)) != la.note_hash
           )
         ORDER BY v.lastName, v.firstName`
    );

    return (result.recordset || []).map((row) => ({
        id: row.id,
        first_name: row.firstName,
        last_name: row.lastName,
        notes: row.notes,
        current_hash: row.current_hash,
        last_analyzed_hash: row.last_analyzed_hash ?? null,
        is_stale: row.last_analyzed_hash !== null && row.last_analyzed_hash !== row.current_hash,
    }));
}
// ─── Inbound SMS helpers ──────────────────────────────────────────────────────

/**
 * Returns the ID of the volunteer recorded as the actor for
 * system-generated volunteer_actions rows (e.g. actions created
 * automatically from inbound SMS messages) where no human operator
 * initiated the action.
 *
 * Phase 3d-8: the first completed volunteer holding a department-admin
 * position in the current department, else the first convention admin
 * (was: the first volunteer whose role was ADMIN).
 *
 * @returns {Promise<number>}
 * @throws {Error} If there is neither a department admin nor a convention admin.
 */
export async function getSystemActorId() {
    const result = await withScope("system", () => exec(
        `DECLARE @dept INT = CAST(SESSION_CONTEXT(N'department_id') AS INT);
         SELECT TOP 1 id
         FROM (
             SELECT v.id, 0 AS pref
             FROM   dbo.volunteer_in v
             WHERE  v.registration_status = 'completed'
               AND  EXISTS (SELECT 1
                            FROM   dbo.member_positions mp
                            JOIN   dbo.positions p ON p.id = mp.position_id AND p.active = 1
                            WHERE  mp.volunteer_id = v.id AND p.is_department_admin = 1
                              AND  (@dept IS NULL OR mp.department_id = @dept))
             UNION ALL
             SELECT v.id, 1 AS pref
             FROM   dbo.volunteer_in v
             WHERE  v.registration_status = 'completed'
               AND  ISNULL(v.is_convention_admin, 0) = 1
         ) x
         ORDER BY pref, id;`,
    ));

    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error("getSystemActorId: no department admin or convention admin found — cannot create system action.");
    return id;
}

/**
 * Returns the current department's active members who receive alerts about
 * incoming volunteer texts (alerts.receiveVolunteerTexts — Overseer and up
 * by default; before phase 3d-5 this was Admins only) and have at least one
 * contact method. Used to send SMS and email alerts when an inbound message
 * is received.
 *
 * @returns {Promise<Array<{
 *   id:         number,
 *   firstName:  string,
 *   lastName:   string,
 *   email:      string|null,
 *   phone:      string|null,
 *   smsCapable: boolean,
 * }>>}
 */
export async function getOverseerContacts() {
    const result = await exec(
        `SELECT v.id, v.firstName, v.lastName, v.email, v.phone, v.smsCapable
         FROM   dbo.volunteer_in v
         JOIN   dbo.department_members m
           ON   m.volunteer_id = v.id AND m.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
         WHERE  ${holdsPermissionSql('v.id', '@permKey')}
           AND  m.active_current_year = 1
           AND  v.registration_status = 'completed'
           AND  (v.email IS NOT NULL OR v.phone IS NOT NULL)
         ORDER BY v.lastName, v.firstName`,
        (req) => req.input('permKey', sql.NVarChar(64), 'alerts.receiveVolunteerTexts'),
    );

    return (result.recordset || []).map((v) => ({
        id: v.id,
        firstName: v.firstName || "",
        lastName: v.lastName || "",
        email: v.email || null,
        phone: v.phone || null,
        smsCapable: !!v.smsCapable,
    }));
}

/**
 * Inserts a record for an inbound freeform SMS message into inbound_sms_messages.
 * Returns the new row's ID, which is stored as source_id on the linked
 * volunteer_actions row (source_type = 'inbound_sms').
 *
 * @param {{
 *   volunteerId:      number|null,
 *   fromPhone:        string,
 *   rawBody:          string,
 *   aiSummary:        string|null,
 *   aiCategory:       string|null,
 *   aiActionItems:    string|null,
 *   aiRawResponse:    string|null,
 *   aiError:          string|null,
 *   promptTokens:     number|null,
 *   completionTokens: number|null,
 * }} data
 * @returns {Promise<number>} The new inbound_sms_messages row ID.
 */
export async function logInboundSmsMessage({
    volunteerId,
    fromPhone,
    rawBody,
    aiSummary,
    aiCategory,
    aiActionItems,
    aiRawResponse,
    aiError,
    promptTokens,
    completionTokens,
}) {
    const result = await exec(
        `INSERT INTO dbo.inbound_sms_messages
             (volunteer_id, from_phone, raw_body,
              ai_summary, ai_category, ai_action_items,
              ai_raw_response, ai_error,
              prompt_tokens, completion_tokens)
         OUTPUT INSERTED.id
         VALUES
             (@volunteerId, @fromPhone, @rawBody,
              @aiSummary, @aiCategory, @aiActionItems,
              @aiRawResponse, @aiError,
              @promptTokens, @completionTokens)`,
        (req) => {
            req.input("volunteerId", sql.Int, volunteerId ?? null);
            req.input("fromPhone", sql.NVarChar(50), fromPhone);
            req.input("rawBody", sql.NVarChar(sql.MAX), rawBody);
            req.input("aiSummary", sql.NVarChar(sql.MAX), aiSummary ?? null);
            req.input("aiCategory", sql.NVarChar(50), aiCategory ?? null);
            req.input("aiActionItems", sql.NVarChar(sql.MAX), aiActionItems ?? null);
            req.input("aiRawResponse", sql.NVarChar(sql.MAX), aiRawResponse ?? null);
            req.input("aiError", sql.NVarChar(sql.MAX), aiError ?? null);
            req.input("promptTokens", sql.Int, promptTokens ?? null);
            req.input("completionTokens", sql.Int, completionTokens ?? null);
        },
    );

    return result.recordset[0].id;
}

/**
 * Appends a timestamped line to a volunteer's notes field.
 * Creates the notes field if it was previously NULL.
 * Used to log inbound SMS messages directly onto the volunteer record
 * so the text appears in the Notes Report.
 *
 * The AI summary is intentionally excluded — only the raw SMS body is
 * appended so notes remain human-authored text.
 *
 * @param {number} volunteerId
 * @param {string} appendText - Pre-formatted line, e.g. "[SMS 6/26/2026 3:14 PM]: I can't work Friday."
 * @returns {Promise<void>}
 */
export async function appendVolunteerNote(volunteerId, appendText) {
    await exec(
        `-- The intake note lives on volunteer_notes for the current department
         -- (inbound SMS runs as department 1 until 2c routes it).
         MERGE dbo.volunteer_notes AS t
         USING (SELECT v.id AS volunteer_id, CAST(SESSION_CONTEXT(N'department_id') AS INT) AS department_id
                FROM dbo.volunteer_in v WHERE v.id = @volunteerId) AS s
         ON t.volunteer_id = s.volunteer_id AND t.department_id = s.department_id
         WHEN MATCHED THEN
             UPDATE SET note = CASE WHEN t.note IS NULL OR LTRIM(RTRIM(t.note)) = '' THEN @appendText ELSE t.note + CHAR(10) + @appendText END, updated_at = SYSUTCDATETIME()
         WHEN NOT MATCHED THEN
             INSERT (volunteer_id, department_id, note)
             VALUES (s.volunteer_id, s.department_id, @appendText);`,
        (req) => {
            req.input("volunteerId", sql.Int, volunteerId);
            req.input("appendText", sql.NVarChar(sql.MAX), appendText);
        },
    );
}/**
 * Returns all unresolved inbound SMS messages joined with volunteer name.
 * Used to populate the Inbound Messages section of the Notes Report.
 *
 * @returns {Promise<Array<{
 *   id:              number,
 *   volunteer_id:    number|null,
 *   first_name:      string,
 *   last_name:       string,
 *   from_phone:      string,
 *   raw_body:        string,
 *   received_at:     string,
 *   ai_summary:      string|null,
 *   ai_category:     string|null,
 *   ai_action_items: string|null,
 *   ai_error:        string|null,
 * }>>}
 */
export async function getUnresolvedInboundSms() {
    // 3.21.1: only texts received since the active convention year started.
    const result = await exec(
        `SELECT
            m.id,
            m.volunteer_id,
            ISNULL(v.firstName, 'Unknown') AS first_name,
            ISNULL(v.lastName,  'Caller')  AS last_name,
            m.from_phone,
            m.raw_body,
            CONVERT(NVARCHAR(30), m.received_at, 127) + N'Z' AS received_at,
            m.ai_summary,
            m.ai_category,
            m.ai_action_items,
            m.ai_error
         FROM dbo.inbound_sms_messages m
         LEFT JOIN dbo.volunteer_in v ON v.id = m.volunteer_id
         WHERE m.resolved = 0
           AND m.received_at >= COALESCE((SELECT TOP 1 cy.started_at FROM dbo.convention_years cy WHERE cy.status = N'active' ORDER BY cy.year DESC), '19000101')
         ORDER BY m.received_at DESC`,
    );

    return (result.recordset || []).map((row) => ({
        id: row.id,
        volunteer_id: row.volunteer_id ?? null,
        first_name: row.first_name,
        last_name: row.last_name,
        from_phone: row.from_phone,
        raw_body: row.raw_body,
        received_at: row.received_at,
        ai_summary: row.ai_summary ?? null,
        ai_category: row.ai_category ?? null,
        ai_action_items: row.ai_action_items ?? null,
        ai_error: row.ai_error ?? null,
    }));
}

/**
 * Marks an inbound SMS message as resolved and completes its linked
 * volunteer_action row (source_type = 'inbound_sms', source_id = id).
 *
 * @param {number} id         - inbound_sms_messages.id
 * @param {number} resolvedBy - volunteer_in.id of the overseer resolving it
 * @returns {Promise<void>}
 */
export async function resolveInboundSmsMessage(id, resolvedBy) {
    await exec(
        `UPDATE dbo.inbound_sms_messages
         SET    resolved = 1
         WHERE  id = @id`,
        (req) => { req.input("id", sql.Int, id); },
    );

    await exec(
        `UPDATE dbo.volunteer_actions
         SET    completed    = 1,
                completed_at = GETUTCDATE(),
                completed_by = @resolvedBy
         WHERE  source_type        = 'inbound_sms'
           AND  source_id          = @id
           AND  ISNULL(completed, 0) = 0`,
        (req) => {
            req.input("id", sql.Int, id);
            req.input("resolvedBy", sql.Int, resolvedBy);
        },
    );
}
/**
 * Returns all resolved inbound SMS messages for the dismissed/archived panel.
 * Mirrors getUnresolvedInboundSms() with resolved = 1.
 *
 * @returns {Promise<Array<{
 *   id:              number,
 *   volunteer_id:    number|null,
 *   first_name:      string,
 *   last_name:       string,
 *   from_phone:      string,
 *   raw_body:        string,
 *   received_at:     string,
 *   ai_summary:      string|null,
 *   ai_category:     string|null,
 * }>>}
 */
export async function getResolvedInboundSms() {
    // 3.21.1: only texts received since the active convention year started.
    const result = await exec(
        `SELECT
            m.id,
            m.volunteer_id,
            ISNULL(v.firstName, 'Unknown') AS first_name,
            ISNULL(v.lastName,  'Caller')  AS last_name,
            m.from_phone,
            m.raw_body,
            CONVERT(NVARCHAR(30), m.received_at, 127) + N'Z' AS received_at,
            m.ai_summary,
            m.ai_category
         FROM dbo.inbound_sms_messages m
         LEFT JOIN dbo.volunteer_in v ON v.id = m.volunteer_id
         WHERE m.resolved = 1
           AND m.received_at >= COALESCE((SELECT TOP 1 cy.started_at FROM dbo.convention_years cy WHERE cy.status = N'active' ORDER BY cy.year DESC), '19000101')
         ORDER BY m.received_at DESC`,
    );

    return (result.recordset || []).map((row) => ({
        id: row.id,
        volunteer_id: row.volunteer_id ?? null,
        first_name: row.first_name,
        last_name: row.last_name,
        from_phone: row.from_phone,
        raw_body: row.raw_body,
        received_at: row.received_at,
        ai_summary: row.ai_summary ?? null,
        ai_category: row.ai_category ?? null,
    }));
}
// ─── AI Blackout Suggestions ──────────────────────────────────────────────────

/**
 * When the department's shifts run on each day of a year, each start and end
 * once (3.33.5). Tells AM from PM in notes and texts (lib/noteTimes.js).
 *
 * @param {number} year
 * @returns {Promise<Array<{ dayId: number, start: number, end: number }>>} Minutes from midnight.
 */
export async function getShiftWindows(year) {
    const result = await exec(
        `SELECT DISTINCT
             cd.id AS dayId,
             DATEDIFF(MINUTE, CAST('00:00' AS TIME), sh.start_time) AS startMins,
             DATEDIFF(MINUTE, CAST('00:00' AS TIME), sh.end_time)   AS endMins
         FROM dbo.shifts sh
         JOIN dbo.sessions se        ON se.id = sh.session_id
         JOIN dbo.convention_days cd ON cd.id = se.convention_day_id
         WHERE cd.year = @year
           AND sh.start_time IS NOT NULL
           AND sh.end_time IS NOT NULL`,
        (req) => {
            req.input("year", sql.Int, year);
        },
    );
    return (result.recordset || []).map((r) => ({ dayId: r.dayId, start: r.startMins, end: r.endMins }));
}

/**
 * Resolves an AI-produced dayHint/timeHint pair into concrete DB IDs and
 * minute values. Called when persisting a suggestion so the scheduler panel
 * can display and apply it without a second resolution step.
 *
 * Resolution logic:
 *  - dayHint  → convention_day_id  (substring match on convention_days.label)
 *  - Full Day  → startMins/endMins from convention_days.program_start/program_end
 *  - Session   → startMins/endMins from the matching session row
 *  - All other types → convention_day_id only; start/end remain null
 *
 * @param {string|null}  dayHint      - "Friday" | "Saturday" | "Sunday"
 * @param {string|null}  timeHint     - "morning" | "afternoon" | "evening"
 * @param {string}       blackoutType - "Full Day" | "Session" | "Custom" | …
 * @param {number}       year         - Convention year (e.g. 2026).
 * @returns {Promise<{ conventionDayId: number|null, startMins: number|null, endMins: number|null }>}
 */
export async function resolveBlackoutHints(dayHint, timeHint, blackoutType, year) {
    if (!dayHint) return { conventionDayId: null, startMins: null, endMins: null };

    const hint = dayHint.toLowerCase();

    // Fetch both day list (for program times) and days-with-sessions in parallel.
    const [rawDays, daysWithSessions] = await Promise.all([
        getConventionDays(year),
        getConventionDaysWithSessions(),
    ]);

    const rawDay = rawDays.find((d) => d.label.toLowerCase().includes(hint));
    if (!rawDay) return { conventionDayId: null, startMins: null, endMins: null };

    const conventionDayId = rawDay.id;

    /** @param {Date|null} t @returns {number|null} */
    const toMins = (t) =>
        t instanceof Date ? t.getUTCHours() * 60 + t.getUTCMinutes() : null;

    if (blackoutType === "Full Day") {
        return {
            conventionDayId,
            startMins: 0,
            endMins: 1440,
        };
    }

    if (blackoutType === "Session" && timeHint) {
        const th = timeHint.toLowerCase();
        const dayWS = daysWithSessions.find((d) => d.id === conventionDayId);
        const sess = dayWS?.sessions.find((s) => s.label.toLowerCase().includes(th));
        if (sess) {
            return {
                conventionDayId,
                startMins: sess.startMin,
                endMins: sess.endMin,
            };
        }
    }

    // Pre-session, Custom, Shift, or unresolvable Session — day only.
    return { conventionDayId, startMins: null, endMins: null };
}

/**
 * Inserts one pending AI blackout suggestion.
 * Returns the new row id.
 *
 * @param {{
 *   volunteerId:     number,
 *   sourceType:      string,
 *   sourceId:        number|null,
 *   blackoutType:    string,
 *   description:     string,
 *   dayHint:         string|null,
 *   timeHint:        string|null,
 *   conventionDayId: number|null,
 *   startMins:       number|null,
 *   endMins:         number|null,
 * }} params
 * @returns {Promise<number>}
 */
export async function createAiBlackoutSuggestion({
    volunteerId,
    sourceType,
    sourceId,
    blackoutType,
    description,
    dayHint,
    timeHint,
    conventionDayId,
    startMins,
    endMins,
}) {
    const result = await exec(
        `INSERT INTO dbo.ai_blackout_suggestions
             (volunteer_id, source_type, source_id, blackout_type, description,
              day_hint, time_hint, convention_day_id, start_mins, end_mins)
         OUTPUT INSERTED.id
         VALUES
             (@volunteerId, @sourceType, @sourceId, @blackoutType, @description,
              @dayHint, @timeHint, @conventionDayId, @startMins, @endMins)`,
        (req) => {
            req.input("volunteerId", sql.Int, volunteerId);
            req.input("sourceType", sql.NVarChar(50), sourceType);
            req.input("sourceId", sql.Int, sourceId ?? null);
            req.input("blackoutType", sql.NVarChar(30), blackoutType);
            req.input("description", sql.NVarChar(500), description);
            req.input("dayHint", sql.NVarChar(20), dayHint ?? null);
            req.input("timeHint", sql.NVarChar(20), timeHint ?? null);
            req.input("conventionDayId", sql.Int, conventionDayId ?? null);
            req.input("startMins", sql.Int, startMins ?? null);
            req.input("endMins", sql.Int, endMins ?? null);
        },
    );
    return result.recordset[0].id;
}

/**
 * Deletes all unapplied suggestions for a given source so that re-analysis
 * or new SMS messages do not stack duplicate suggestions.
 *
 * @param {string}      sourceType - 'intake_note' | 'inbound_sms'
 * @param {number|null} sourceId   - Analysis or SMS message row id.
 * @returns {Promise<void>}
 */
export async function clearUnappliedSuggestionsForSource(sourceType, sourceId) {
    if (sourceId == null) return;
    await exec(
        `DELETE FROM dbo.ai_blackout_suggestions
         WHERE source_type = @sourceType
           AND source_id   = @sourceId
           AND applied     = 0`,
        (req) => {
            req.input("sourceType", sql.NVarChar(50), sourceType);
            req.input("sourceId", sql.Int, sourceId);
        },
    );
}

/**
 * Returns all pending (unapplied) blackout suggestions for a volunteer,
 * joined with convention day label for display.
 *
 * @param {number} volunteerId
 * @returns {Promise<Array<{
 *   id:               number,
 *   source_type:      string,
 *   source_id:        number|null,
 *   blackout_type:    string,
 *   description:      string,
 *   day_hint:         string|null,
 *   time_hint:        string|null,
 *   convention_day_id: number|null,
 *   day_label:        string|null,
 *   start_mins:       number|null,
 *   end_mins:         number|null,
 *   created_at:       string,
 * }>>}
 */
export async function getVolunteerPendingConstraints(volunteerId) {
    const result = await exec(
        `SELECT
            s.id,
            s.source_type,
            s.source_id,
            s.blackout_type,
            s.description,
            s.day_hint,
            s.time_hint,
            s.convention_day_id,
            cd.label                                AS day_label,
            s.start_mins,
            s.end_mins,
            CONVERT(NVARCHAR(30), s.created_at, 127) + N'Z'    AS created_at
         FROM dbo.ai_blackout_suggestions s
         LEFT JOIN dbo.convention_days cd ON cd.id = s.convention_day_id
         WHERE s.volunteer_id = @volunteerId
           AND s.applied      = 0
         ORDER BY s.created_at DESC`,
        (req) => { req.input("volunteerId", sql.Int, volunteerId); },
    );

    return (result.recordset || []).map((r) => ({
        id: r.id,
        source_type: r.source_type,
        source_id: r.source_id ?? null,
        blackout_type: r.blackout_type,
        description: r.description,
        day_hint: r.day_hint ?? null,
        time_hint: r.time_hint ?? null,
        convention_day_id: r.convention_day_id ?? null,
        day_label: r.day_label ?? null,
        start_mins: r.start_mins ?? null,
        end_mins: r.end_mins ?? null,
        created_at: r.created_at,
    }));
}

/**
 * Marks a suggestion as applied and creates the corresponding volunteer_blackouts
 * row. Uses createBlackout() (single additive INSERT) rather than
 * saveVolunteerBlackouts() (replace-all) so existing blackouts are preserved.
 *
 * @param {{
 *   suggestionId:    number,
 *   volunteerId:     number,
 *   conventionDayId: number,
 *   startMins:       number,
 *   endMins:         number,
 *   reason:          string|null,
 *   appliedBy:       number,
 * }} params
 * @returns {Promise<{ blackoutId: number }>}
 */
export async function applyBlackoutSuggestion({
    suggestionId,
    volunteerId,
    conventionDayId,
    startMins,
    endMins,
    reason,
    appliedBy,
}) {
    // Create the blackout row (additive — does not touch other blackouts).
    const blackoutId = await createBlackout({
        volunteerId,
        conventionDayId,
        startMins,
        endMins,
        reason: reason || null,
        createdBy: String(appliedBy),
    });

    // Look up suggestion source before marking applied — needed for SMS auto-resolve.
    const sugRow = await exec(
        `SELECT source_type, source_id FROM dbo.ai_blackout_suggestions WHERE id = @id`,
        (req) => { req.input("id", sql.Int, suggestionId); },
    );
    const { source_type: srcType, source_id: srcId } = sugRow.recordset?.[0] ?? {};

    // Mark the suggestion applied.
    await exec(
        `UPDATE dbo.ai_blackout_suggestions
         SET    applied    = 1,
                applied_at = GETUTCDATE(),
                applied_by = @appliedBy
         WHERE  id = @id`,
        (req) => {
            req.input("id", sql.Int, suggestionId);
            req.input("appliedBy", sql.Int, appliedBy);
        },
    );

    // If this suggestion came from an inbound SMS, check whether all suggestions
    // for that message are now applied. If so, auto-resolve the SMS and complete
    // its linked volunteer_action.
    if (srcType === "inbound_sms" && srcId != null) {
        const remainingRes = await exec(
            `SELECT COUNT(*) AS remaining
             FROM   dbo.ai_blackout_suggestions
             WHERE  source_type = 'inbound_sms'
               AND  source_id   = @srcId
               AND  applied     = 0`,
            (req) => { req.input("srcId", sql.Int, srcId); },
        );
        const remaining = remainingRes.recordset?.[0]?.remaining ?? 1;

        if (remaining === 0) {
            await exec(
                `UPDATE dbo.inbound_sms_messages
                 SET    resolved = 1
                 WHERE  id = @srcId`,
                (req) => { req.input("srcId", sql.Int, srcId); },
            );
            await exec(
                `UPDATE dbo.volunteer_actions
                 SET    completed    = 1,
                        completed_at = GETUTCDATE(),
                        completed_by = @appliedBy
                 WHERE  source_type        = 'inbound_sms'
                   AND  source_id          = @srcId
                   AND  ISNULL(completed, 0) = 0`,
                (req) => {
                    req.input("srcId", sql.Int, srcId);
                    req.input("appliedBy", sql.Int, appliedBy);
                },
            );
        }
    }

    return { blackoutId };
}
/**
 * Deletes all unapplied intake note blackout suggestions for a volunteer.
 * Called before persisting new suggestions from a fresh analysis so that
 * re-running analysis never stacks duplicate suggestions.
 *
 * @param {number} volunteerId
 * @returns {Promise<void>}
 */
export async function clearUnappliedIntakeNoteSuggestions(volunteerId) {
    await exec(
        `DELETE FROM dbo.ai_blackout_suggestions
         WHERE source_type  = 'intake_note'
           AND volunteer_id = @volunteerId
           AND applied      = 0`,
        (req) => { req.input("volunteerId", sql.Int, volunteerId); },
    );
}

/**
 * Deletes a single unapplied blackout suggestion by id.
 * Only deletes if applied = 0 — applied suggestions are permanent records.
 *
 * @param {number} id
 * @returns {Promise<void>}
 */
export async function deleteBlackoutSuggestion(id) {
    await exec(
        `DELETE FROM dbo.ai_blackout_suggestions
         WHERE id      = @id
           AND applied = 0`,
        (req) => { req.input("id", sql.Int, id); },
    );
}
// ─── Schedule Violations ──────────────────────────────────────────────────────

/**
 * Crew roles below their Min for the given convention year (3.4.0: per role,
 * from shift_role_slots). Used by the rule engine: a lead-tier shortfall is
 * reported as 'missing_lead', the rest as 'understaffed'.
 *
 * min_count / target_count / max_count are the role's Min / Target / Max
 * at that location (3.8.2; were named vol_min / vol_ideal / vol_max).
 *
 * @param {number} year
 * @returns {Promise<Array<{
 *   slot_id:        number,
 *   shift_id:       number,
 *   shift_label:    string,
 *   role_id:        number,
 *   role_name:      string,
 *   role_tier:      'lead'|'assistant'|'member',
 *   min_count:      number,
 *   target_count:   number,
 *   max_count:      number,
 *   location_name:  string|null,
 *   day_id:         number,
 *   day_label:      string,
 *   assigned_count: number,
 * }>>}
 */
export async function getSlotStaffingForYear(year) {
    const result = await exec(
        `SELECT
            sa.id                  AS slot_id,
            sa.shift_id,
            sh.label               AS shift_label,
            cr.id                  AS role_id,
            cr.name                AS role_name,
            cr.tier                AS role_tier,
            srs.min_count,
            srs.target_count,
            srs.max_count,
            lt.name                AS location_name,
            cd.id                  AS day_id,
            cd.label               AS day_label,
            (SELECT COUNT(*)
             FROM dbo.shift_slot_assignments ssa
             WHERE ssa.schedule_assignment_id = sa.id
               AND ssa.role_id = srs.role_id) AS assigned_count
         FROM      dbo.shift_role_slots      srs
         JOIN      dbo.crew_roles            cr  ON cr.id  = srs.role_id
         JOIN      dbo.schedule_assignments  sa  ON sa.id  = srs.schedule_assignment_id
         JOIN      dbo.shifts                sh  ON sh.id  = sa.shift_id
         JOIN      dbo.sessions              se  ON se.id  = sh.session_id
         JOIN      dbo.convention_days       cd  ON cd.id  = se.convention_day_id
         LEFT JOIN dbo.locations_tasks       lt  ON lt.id  = sa.location_task_id
         WHERE  cd.year = @year
           AND  srs.min_count > 0
           AND  (SELECT COUNT(*)
                 FROM dbo.shift_slot_assignments ssa
                 WHERE ssa.schedule_assignment_id = sa.id
                   AND ssa.role_id = srs.role_id) < srs.min_count
         ORDER BY cd.id, sh.start_time, lt.name, ${roleTierRankSql('cr')}, cr.sort_order`,
        (req) => { req.input("year", sql.Int, year); },
    );

    return (result.recordset || []).map((r) => ({
        slot_id: r.slot_id,
        shift_id: r.shift_id,
        shift_label: r.shift_label,
        role_id: r.role_id,
        role_name: r.role_name || '',
        role_tier: r.role_tier,
        min_count: Number(r.min_count) || 0,
        target_count: Number(r.target_count) || 0,
        max_count: Number(r.max_count) || 0,
        location_name: r.location_name ?? null,
        day_id: r.day_id,
        day_label: r.day_label,
        assigned_count: r.assigned_count,
    }));
}

/**
 * Shift set-up problems that break the Scheduler grid (3.5.0), for the given
 * convention year:
 *   - 'bad_times': a shift that ends at or before it starts (drawn as a
 *     collapsed block whose seats can't be reached). Timelines refuses these
 *     since 3.5.0; this finds any saved earlier.
 *   - 'duplicate_location': a location attached to a shift more than once
 *     (both copies are drawn on top of each other, and one person can be
 *     placed in both). schedule_assignment_id is the later copy — the one
 *     to remove (its seats, if any, are listed in seated_count).
 *
 * @param {number} year
 * @returns {Promise<Array<{
 *   kind:          'bad_times'|'duplicate_location',
 *   shift_id:      number,
 *   shift_label:   string,
 *   crew_name:     string|null,
 *   day_id:        number,
 *   day_label:     string,
 *   start_time:    string,
 *   end_time:      string,
 *   location_name: string|null,
 *   schedule_assignment_id: number|null,
 *   seated_count:  number,
 * }>>}
 */
export async function getShiftSetupProblemsForYear(year) {
    const result = await exec(
        `SELECT 'bad_times' AS kind, sh.id AS shift_id, sh.label AS shift_label,
                sc.name AS crew_name, cd.id AS day_id, cd.label AS day_label,
                CONVERT(VARCHAR(5), sh.start_time, 108) AS start_time,
                CONVERT(VARCHAR(5), sh.end_time, 108)   AS end_time,
                CAST(NULL AS NVARCHAR(200)) AS location_name,
                CAST(NULL AS INT) AS schedule_assignment_id,
                0 AS seated_count
         FROM   dbo.shifts sh
         JOIN   dbo.sessions se        ON se.id = sh.session_id
         JOIN   dbo.convention_days cd ON cd.id = se.convention_day_id
         LEFT JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
         WHERE  cd.year = @year AND sh.end_time <= sh.start_time
         UNION ALL
         SELECT 'duplicate_location', sh.id, sh.label, sc.name, cd.id, cd.label,
                CONVERT(VARCHAR(5), sh.start_time, 108),
                CONVERT(VARCHAR(5), sh.end_time, 108),
                lt.name, sa.id,
                (SELECT COUNT(*) FROM dbo.shift_slot_assignments ssa
                 WHERE ssa.schedule_assignment_id = sa.id)
         FROM   dbo.schedule_assignments sa
         JOIN   dbo.shifts sh          ON sh.id = sa.shift_id
         JOIN   dbo.sessions se        ON se.id = sh.session_id
         JOIN   dbo.convention_days cd ON cd.id = se.convention_day_id
         LEFT JOIN dbo.locations_tasks lt ON lt.id = sa.location_task_id
         LEFT JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
         WHERE  cd.year = @year
           AND  EXISTS (SELECT 1 FROM dbo.schedule_assignments first_sa
                        WHERE first_sa.shift_id = sa.shift_id
                          AND first_sa.location_task_id = sa.location_task_id
                          AND first_sa.id < sa.id)
         ORDER BY day_id, start_time`,
        (req) => { req.input("year", sql.Int, year); },
    );
    return (result.recordset || []).map((r) => ({
        kind: r.kind,
        shift_id: r.shift_id,
        shift_label: r.shift_label || '',
        crew_name: r.crew_name ?? null,
        day_id: r.day_id,
        day_label: r.day_label,
        start_time: r.start_time,
        end_time: r.end_time,
        location_name: r.location_name ?? null,
        schedule_assignment_id: r.schedule_assignment_id ?? null,
        seated_count: Number(r.seated_count) || 0,
    }));
}

/**
 * People seated in a crew role whose requirement they don't meet (3.4.0),
 * for the given convention year — e.g. placed before the requirement was
 * set, or before a position was taken away. The Scheduler refuses new
 * placements like these; the rule engine reports the ones already there as
 * 'role_requirement'.
 *
 * @param {number} year
 * @returns {Promise<Array<{
 *   volunteer_id:   number,
 *   volunteer_name: string,
 *   shift_id:       number,
 *   shift_label:    string,
 *   day_id:         number,
 *   day_label:      string,
 *   location_name:  string|null,
 *   schedule_assignment_id: number,
 *   role_id:        number,
 *   role_name:      string,
 *   required_permission:  string|null,
 *   required_position:    string|null,
 * }>>}
 */
export async function getRoleRequirementGapsForYear(year) {
    const result = await exec(
        `SELECT
            ssa.volunteer_id,
            v.firstName + N' ' + v.lastName AS volunteer_name,
            sa.shift_id,
            sh.label               AS shift_label,
            cd.id                  AS day_id,
            cd.label               AS day_label,
            lt.name                AS location_name,
            sa.id                  AS schedule_assignment_id,
            cr.id                  AS role_id,
            cr.name                AS role_name,
            cr.required_permission,
            rp.name                AS required_position
         FROM      dbo.shift_slot_assignments ssa
         JOIN      dbo.crew_roles            cr  ON cr.id  = ssa.role_id
         JOIN      dbo.volunteer_in          v   ON v.id   = ssa.volunteer_id
         JOIN      dbo.schedule_assignments  sa  ON sa.id  = ssa.schedule_assignment_id
         JOIN      dbo.shifts                sh  ON sh.id  = sa.shift_id
         JOIN      dbo.sessions              se  ON se.id  = sh.session_id
         JOIN      dbo.convention_days       cd  ON cd.id  = se.convention_day_id
         LEFT JOIN dbo.locations_tasks       lt  ON lt.id  = sa.location_task_id
         LEFT JOIN dbo.positions             rp  ON rp.id  = cr.required_position_id
         WHERE  cd.year = @year
           AND  (cr.required_permission IS NOT NULL OR cr.required_position_id IS NOT NULL)
           AND  NOT ${meetsRoleRequirementSql('ssa.volunteer_id', 'cr')}
         ORDER BY cd.id, sh.start_time, v.lastName, v.firstName`,
        (req) => { req.input("year", sql.Int, year); },
    );
    return (result.recordset || []).map((r) => ({
        volunteer_id: r.volunteer_id,
        volunteer_name: r.volunteer_name,
        shift_id: r.shift_id,
        shift_label: r.shift_label,
        day_id: r.day_id,
        day_label: r.day_label,
        location_name: r.location_name ?? null,
        schedule_assignment_id: r.schedule_assignment_id,
        role_id: r.role_id,
        role_name: r.role_name || '',
        required_permission: r.required_permission ?? null,
        required_position: r.required_position ?? null,
    }));
}

/**
 * Returns the most recent violation run for a given year, including all of
 * its violations joined with volunteer name and day label.
 *
 * Returns null when no run exists for the year.
 *
 * @param {number} year
 * @returns {Promise<object|null>}
 */
export async function getLatestScheduleViolationRun(year) {
    const runRes = await exec(
        `SELECT TOP 1
            r.id,
            r.year,
            r.schedule_hash,
            r.triggered_by,
            v.firstName + ' ' + v.lastName AS triggered_by_name,
            -- UTC with a "Z" (3.5.1): without it the browser read the UTC
            -- time as local and showed it hours ahead.
            CONVERT(NVARCHAR(30), r.triggered_at, 127) + N'Z' AS triggered_at,
            r.violation_count
         FROM      dbo.schedule_violation_runs r
         LEFT JOIN dbo.volunteer_in            v ON v.id = r.triggered_by
         WHERE  r.year = @year
         ORDER BY r.triggered_at DESC`,
        (req) => { req.input("year", sql.Int, year); },
    );

    const run = runRes.recordset?.[0];
    if (!run) return null;

    const violRes = await exec(
        `SELECT
            sv.id,
            sv.volunteer_id,
            vi.firstName + ' ' + vi.lastName AS volunteer_name,
            sv.shift_id,
            sv.shift_id_2,
            sv.convention_day_id,
            cd.label                          AS day_label,
            sv.violation_type,
            sv.severity,
            sv.confidence,
            sv.description,
            sv.ai_suggestion,
            sv.ai_question,
            sv.overseer_response,
            sv.schedule_assignment_id,
            sv.role_id,
            sv.acknowledged,
            sv.acknowledged_by,
            ab.firstName + ' ' + ab.lastName  AS acknowledged_by_name,
            CONVERT(NVARCHAR(30), sv.acknowledged_at, 127) + N'Z' AS acknowledged_at
         FROM      dbo.schedule_violations sv
         LEFT JOIN dbo.volunteer_in        vi ON vi.id = sv.volunteer_id
         LEFT JOIN dbo.convention_days     cd ON cd.id = sv.convention_day_id
         LEFT JOIN dbo.volunteer_in        ab ON ab.id = sv.acknowledged_by
         WHERE  sv.run_id = @runId
         ORDER BY
             CASE sv.severity
                 WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3
                 WHEN 'low'      THEN 4 WHEN 'info'  THEN 5 ELSE 6
             END,
             sv.id`,
        (req) => { req.input("runId", sql.Int, run.id); },
    );

    return {
        id: run.id,
        year: run.year,
        schedule_hash: run.schedule_hash,
        triggered_by: run.triggered_by ?? null,
        triggered_by_name: run.triggered_by_name ?? null,
        triggered_at: run.triggered_at,
        violation_count: run.violation_count,
        violations: (violRes.recordset || []).map((v) => ({
            id: v.id,
            volunteer_id: v.volunteer_id ?? null,
            volunteer_name: v.volunteer_name ?? null,
            shift_id: v.shift_id ?? null,
            shift_id_2: v.shift_id_2 ?? null,
            convention_day_id: v.convention_day_id,
            day_label: v.day_label ?? null,
            violation_type: v.violation_type,
            severity: v.severity ?? null,
            confidence: v.confidence !== null ? Number(v.confidence) : null,
            description: v.description,
            ai_suggestion: v.ai_suggestion ?? null,
            ai_question: v.ai_question ?? null,
            schedule_assignment_id: v.schedule_assignment_id ?? null,
            role_id: v.role_id ?? null,
            overseer_response: v.overseer_response ?? null,
            acknowledged: !!v.acknowledged,
            acknowledged_by: v.acknowledged_by ?? null,
            acknowledged_by_name: v.acknowledged_by_name ?? null,
            acknowledged_at: v.acknowledged_at ?? null,
        })),
    };
}

/**
 * Inserts a new schedule violation run header.
 *
 * @param {{ year: number, scheduleHash: string, triggeredBy: number|null, violationCount: number }} p
 * @returns {Promise<number>} New run id.
 */
export async function insertScheduleViolationRun({ year, scheduleHash, triggeredBy, violationCount }) {
    const result = await exec(
        `INSERT INTO dbo.schedule_violation_runs
             (year, schedule_hash, triggered_by, violation_count)
         OUTPUT INSERTED.id
         VALUES (@year, @hash, @triggeredBy, @count)`,
        (req) => {
            req.input("year", sql.Int, year);
            req.input("hash", sql.NVarChar(64), scheduleHash);
            req.input("triggeredBy", sql.Int, triggeredBy ?? null);
            req.input("count", sql.Int, violationCount);
        },
    );
    return result.recordset[0].id;
}

/**
 * Inserts one schedule violation row.
 *
 * @param {{
 *   runId:          number,
 *   volunteerId:    number|null,
 *   shiftId:        number|null,
 *   shiftId2:       number|null,
 *   conventionDayId: number,
 *   violationType:  string,
 *   severity:       string|null,
 *   confidence:     number|null,
 *   description:    string,
 *   aiSuggestion:   string|null,
 *   aiQuestion:     string|null,
 *   scheduleAssignmentId?: number|null,
 *   roleId?:        number|null,
 * }} p  scheduleAssignmentId / roleId (3.5.0): the location and crew role a
 *       staffing or role finding is about, for its "Go fix it" link.
 * @returns {Promise<number>} New violation id.
 */
export async function insertScheduleViolation({
    runId, volunteerId, shiftId, shiftId2, conventionDayId,
    violationType, severity, confidence, description, aiSuggestion, aiQuestion,
    scheduleAssignmentId, roleId,
}) {
    const result = await exec(
        `INSERT INTO dbo.schedule_violations
             (run_id, volunteer_id, shift_id, shift_id_2, convention_day_id,
              violation_type, severity, confidence, description, ai_suggestion, ai_question,
              schedule_assignment_id, role_id)
         OUTPUT INSERTED.id
         VALUES
             (@runId, @volunteerId, @shiftId, @shiftId2, @conventionDayId,
              @violationType, @severity, @confidence, @description, @aiSuggestion, @aiQuestion,
              @scheduleAssignmentId, @roleId)`,
        (req) => {
            req.input("runId", sql.Int, runId);
            req.input("volunteerId", sql.Int, volunteerId ?? null);
            req.input("shiftId", sql.Int, shiftId ?? null);
            req.input("shiftId2", sql.Int, shiftId2 ?? null);
            req.input("conventionDayId", sql.Int, conventionDayId);
            req.input("violationType", sql.NVarChar(50), violationType);
            req.input("severity", sql.NVarChar(20), severity ?? null);
            req.input("confidence", sql.Decimal(3, 2), confidence ?? null);
            req.input("description", sql.NVarChar(sql.MAX), description);
            req.input("aiSuggestion", sql.NVarChar(sql.MAX), aiSuggestion ?? null);
            req.input("aiQuestion", sql.NVarChar(sql.MAX), aiQuestion ?? null);
            req.input("scheduleAssignmentId", sql.Int, scheduleAssignmentId ?? null);
            req.input("roleId", sql.Int, roleId ?? null);
        },
    );
    return result.recordset[0].id;
}

/**
 * Marks a violation acknowledged.
 *
 * @param {number} id
 * @param {number} acknowledgedBy
 * @returns {Promise<void>}
 */
export async function acknowledgeScheduleViolation(id, acknowledgedBy) {
    await exec(
        `UPDATE dbo.schedule_violations
         SET    acknowledged    = 1,
                acknowledged_by = @acknowledgedBy,
                acknowledged_at = GETUTCDATE()
         WHERE  id = @id`,
        (req) => {
            req.input("id", sql.Int, id);
            req.input("acknowledgedBy", sql.Int, acknowledgedBy);
        },
    );
}

/**
 * Saves the overseer's plain-text response to an AI question.
 *
 * @param {number} id
 * @param {string} response
 * @returns {Promise<void>}
 */
export async function saveViolationOverseerResponse(id, response) {
    await exec(
        `UPDATE dbo.schedule_violations
         SET    overseer_response = @response
         WHERE  id = @id`,
        (req) => {
            req.input("id", sql.Int, id);
            req.input("response", sql.NVarChar(sql.MAX), response);
        },
    );
}

/**
 * Fetches a single violation by id, including volunteer and day label.
 * Used by the re-analyze route.
 *
 * @param {number} id
 * @returns {Promise<object|null>}
 */
export async function getScheduleViolationById(id) {
    const result = await exec(
        `SELECT
            sv.*,
            vi.firstName + ' ' + vi.lastName AS volunteer_name,
            cd.label                          AS day_label
         FROM      dbo.schedule_violations sv
         LEFT JOIN dbo.volunteer_in        vi ON vi.id = sv.volunteer_id
         LEFT JOIN dbo.convention_days     cd ON cd.id = sv.convention_day_id
         WHERE sv.id = @id`,
        (req) => { req.input("id", sql.Int, id); },
    );
    return result.recordset?.[0] ?? null;
}

/**
 * Updates AI result fields on a violation after a targeted re-analysis.
 *
 * @param {number} id
 * @param {{ aiSuggestion: string|null, aiQuestion: string|null, confidence: number|null }} p
 * @returns {Promise<void>}
 */
export async function updateViolationAiResult(id, { aiSuggestion, aiQuestion, confidence }) {
    await exec(
        `UPDATE dbo.schedule_violations
         SET    ai_suggestion = @aiSuggestion,
                ai_question   = @aiQuestion,
                confidence    = @confidence
         WHERE  id = @id`,
        (req) => {
            req.input("id", sql.Int, id);
            req.input("aiSuggestion", sql.NVarChar(sql.MAX), aiSuggestion ?? null);
            req.input("aiQuestion", sql.NVarChar(sql.MAX), aiQuestion ?? null);
            req.input("confidence", sql.Decimal(3, 2), confidence ?? null);
        },
    );
}

/**
 * Returns all violations in a run that share a given ai_question text
 * and have an overseer_response already saved.
 * Used for bulk re-analysis after a new rule is created from a response.
 *
 * @param {number} runId
 * @param {string} aiQuestion - Exact ai_question string to match.
 * @returns {Promise<Array<object>>}
 */
export async function getViolationsByQuestion(runId, aiQuestion) {
    const result = await exec(
        `SELECT
            sv.id,
            sv.description,
            sv.ai_question,
            sv.overseer_response,
            sv.convention_day_id,
            cd.label                          AS day_label,
            sv.volunteer_id,
            vi.firstName + ' ' + vi.lastName  AS volunteer_name
         FROM      dbo.schedule_violations sv
         LEFT JOIN dbo.convention_days     cd ON cd.id = sv.convention_day_id
         LEFT JOIN dbo.volunteer_in        vi ON vi.id = sv.volunteer_id
         WHERE  sv.run_id     = @runId
           AND  sv.ai_question = @aiQuestion
         ORDER BY sv.id`,
        (req) => {
            req.input("runId", sql.Int, runId);
            req.input("aiQuestion", sql.NVarChar(sql.MAX), aiQuestion);
        },
    );
    return (result.recordset || []).map((v) => ({
        id: v.id,
        description: v.description,
        ai_question: v.ai_question,
        overseer_response: v.overseer_response ?? null,
        convention_day_id: v.convention_day_id,
        day_label: v.day_label ?? null,
        volunteer_id: v.volunteer_id ?? null,
        volunteer_name: v.volunteer_name ?? null,
    }));
}
// ─── Schedule Analysis Rules ──────────────────────────────────────────────────

/**
 * Returns all schedule analysis rules ordered by sort_order.
 * Pass { activeOnly: true } to exclude inactive rules (for AI injection).
 *
 * @param {{ activeOnly?: boolean }} [opts]
 * @returns {Promise<Array<{ id: number, rule_text: string, sort_order: number, active: boolean }>>}
 */
export async function getScheduleAnalysisRules({ activeOnly = false } = {}) {
    const result = await exec(
        `SELECT id, rule_text, sort_order, active
         FROM   dbo.schedule_analysis_rules
         ${activeOnly ? "WHERE active = 1" : ""}
         ORDER  BY sort_order, id`,
    );
    return (result.recordset || []).map((r) => ({
        id: r.id,
        rule_text: r.rule_text,
        sort_order: r.sort_order,
        active: !!r.active,
    }));
}

/**
 * @param {{ ruleText: string, sortOrder: number, createdBy: number }} p
 * @returns {Promise<number>} New rule id.
 */
export async function createScheduleAnalysisRule({ ruleText, sortOrder, createdBy }) {
    const result = await exec(
        `INSERT INTO dbo.schedule_analysis_rules (rule_text, sort_order, created_by)
         OUTPUT INSERTED.id
         VALUES (@ruleText, @sortOrder, @createdBy)`,
        (req) => {
            req.input("ruleText", sql.NVarChar(sql.MAX), ruleText);
            req.input("sortOrder", sql.Int, sortOrder);
            req.input("createdBy", sql.Int, createdBy);
        },
    );
    return result.recordset[0].id;
}

/**
 * Updates rule_text and/or sort_order on a rule.
 *
 * @param {{ id: number, ruleText?: string, sortOrder?: number, updatedBy: number }} p
 * @returns {Promise<void>}
 */
export async function updateScheduleAnalysisRule({ id, ruleText, sortOrder, updatedBy }) {
    await exec(
        `UPDATE dbo.schedule_analysis_rules
         SET    rule_text  = COALESCE(@ruleText, rule_text),
                sort_order = COALESCE(@sortOrder, sort_order),
                updated_by = @updatedBy,
                updated_at = GETUTCDATE()
         WHERE  id = @id`,
        (req) => {
            req.input("id", sql.Int, id);
            req.input("ruleText", sql.NVarChar(sql.MAX), ruleText ?? null);
            req.input("sortOrder", sql.Int, sortOrder ?? null);
            req.input("updatedBy", sql.Int, updatedBy);
        },
    );
}

/**
 * Toggles the active bit on a rule.
 *
 * @param {number} id
 * @returns {Promise<void>}
 */
export async function toggleScheduleAnalysisRule(id) {
    await exec(
        `UPDATE dbo.schedule_analysis_rules
         SET    active = CASE WHEN active = 1 THEN 0 ELSE 1 END
         WHERE  id = @id`,
        (req) => { req.input("id", sql.Int, id); },
    );
}

/**
 * Deletes a rule permanently.
 *
 * @param {number} id
 * @returns {Promise<void>}
 */
export async function deleteScheduleAnalysisRule(id) {
    await exec(
        `DELETE FROM dbo.schedule_analysis_rules WHERE id = @id`,
        (req) => { req.input("id", sql.Int, id); },
    );
}
// ============================================================
// Parking Counter
// ============================================================

/**
 * Fetch all active locations for a given year that have a capacity value set.
 * Used to populate the location picker on the Parking Counter page.
 *
 * @param {number} year
 * @returns {Promise<Array<{ id: number, name: string, capacity: number }>>}
 */
export async function getActiveLocationsForYear(year) {
    const result = await exec(
        `SELECT   id, name, capacity
         FROM     dbo.locations_tasks
         WHERE    year     = @year
           AND    type     = 'location'
           AND    active   = 1
           AND    capacity IS NOT NULL
         ORDER BY name ASC;`,
        (req) => {
            req.input('year', sql.Int, year);
        }
    );
    return result.recordset || [];
}

/**
 * Return the convention day whose date matches the supplied ISO date string.
 * Returns null when today is not a scheduled convention day.
 *
 * @param {number} year
 * @param {string} todayIso  Local date in YYYY-MM-DD format.
 * @returns {Promise<{ id: number, label: string, convention_date: Date, program_start: string, program_end: string } | null>}
 */
export async function getTodayConventionDay(year, todayIso) {
    const result = await exec(
        `SELECT TOP (1)
             id, label, convention_date, program_start, program_end
         FROM dbo.convention_days
         WHERE year            = @year
           AND convention_date = @date;`,
        (req) => {
            req.input('year', sql.Int, year);
            // Noon UTC avoids date-boundary shifts from the driver's
            // local-to-UTC conversion of a midnight Date object.
            req.input('date', sql.Date, new Date(todayIso.slice(0, 10) + 'T12:00:00Z'));
        }
    );
    return result.recordset?.[0] ?? null;
}

/**
 * Insert a single parking count record.
 * Called for 1-second heartbeats (isFinal = false, isManual = false),
 * tap-counter final submissions (isFinal = true, isManual = false),
 * and manually entered counts (isFinal = true, isManual = true).
 *
 * @param {{
 *   volunteerId:     number,
 *   locationTaskId:  number,
 *   conventionDayId: number,
 *   count:           number,
 *   isFinal:         boolean,
 *   isManual?:       boolean,
 * }} data
 * @returns {Promise<void>}
 */
export async function insertParkingCount(data) {
    await exec(
        `INSERT INTO dbo.parking_counts
             (volunteer_id, location_task_id, convention_day_id, count, is_final, is_manual, sub_location_id)
         VALUES
             (@volunteerId, @locationTaskId, @conventionDayId, @count, @isFinal, @isManual, @subLocationId);`,
        (req) => {
            req.input('volunteerId', sql.Int, data.volunteerId);
            req.input('locationTaskId', sql.Int, data.locationTaskId);
            req.input('conventionDayId', sql.Int, data.conventionDayId);
            req.input('count', sql.Int, data.count);
            req.input('isFinal', sql.Bit, data.isFinal ? 1 : 0);
            req.input('isManual', sql.Bit, data.isManual ? 1 : 0);
            req.input('subLocationId', sql.Int, data.subLocationId ?? null);
        }
    );
}

/**
 * Fetch parking count data for the oversight time-series report.
 *
 * Records are bucketed into 15-minute intervals (floor to the nearest
 * quarter hour in UTC). Within each bucket, the peak count from each
 * volunteer is taken, then summed across volunteers per sub-location —
 * giving a granular count per entrance/floor/etc at each quarter-hour mark.
 * Counts without a sub_location_id are grouped under (unassigned).
 *
 * Note: bucket values are UTC DATETIME2. The frontend should convert
 * to Eastern Time before rendering chart axis labels.
 *
 * @param {number} dayId  convention_days.id
 * @returns {Promise<Array<{
 *   location_task_id:  number,
 *   location_name:     string,
 *   capacity:          number | null,
 *   sub_location_id:   number | null,
 *   sub_location_name: string | null,
 *   sub_type_name:     string | null,
 *   bucket:            Date,
 *   total_count:       number,
 * }>>}
 */
export async function getParkingCountReportData(dayId) {
    const result = await exec(
        `WITH bucketed AS (
             SELECT
                 pc.location_task_id,
                 pc.sub_location_id,
                 pc.volunteer_id,
                 DATEADD(MINUTE,
                     (DATEDIFF(MINUTE, '2000-01-01', pc.recorded_at) / 15) * 15,
                     '2000-01-01'
                 )                 AS bucket,
                 MAX(pc.count)     AS peak_count
             FROM  dbo.parking_counts pc
             WHERE pc.convention_day_id = @dayId
             GROUP BY
                 pc.location_task_id,
                 pc.sub_location_id,
                 pc.volunteer_id,
                 DATEADD(MINUTE,
                     (DATEDIFF(MINUTE, '2000-01-01', pc.recorded_at) / 15) * 15,
                     '2000-01-01'
                 )
         )
         SELECT
             b.location_task_id,
             lt.name               AS location_name,
             lt.capacity,
             b.sub_location_id,
             lsl.name              AS sub_location_name,
             svl.display_name      AS sub_type_name,
             b.bucket,
             SUM(b.peak_count)     AS total_count
         FROM  bucketed b
         JOIN  dbo.locations_tasks lt
             ON lt.id = b.location_task_id
         LEFT JOIN dbo.location_sub_locations lsl
             ON lsl.id = b.sub_location_id
         LEFT JOIN dbo.system_variable_lists svl
             ON svl.id = lsl.sub_type_id
         GROUP BY
             b.location_task_id, lt.name, lt.capacity,
             b.sub_location_id,  lsl.name, svl.display_name,
             b.bucket
         ORDER BY b.location_task_id, b.sub_location_id, b.bucket;`,
        (req) => {
            req.input('dayId', sql.Int, dayId);
        }
    );
    return result.recordset || [];
}

/**
 * Delete all parking_counts records for a specific location on a given day.
 * Called by ASSISTANT_ADMIN+ to reset erroneous count data.
 * Hard-deletes — data cannot be recovered after this call.
 *
 * @param {number} locationTaskId   locations_tasks.id
 * @param {number} conventionDayId  convention_days.id
 * @returns {Promise<{ rowsDeleted: number }>}
 */
export async function deleteLocationCounts(locationTaskId, conventionDayId) {
    const result = await exec(
        `DELETE FROM dbo.parking_counts
         WHERE location_task_id  = @locationTaskId
           AND convention_day_id = @conventionDayId;`,
        (req) => {
            req.input('locationTaskId', sql.Int, locationTaskId);
            req.input('conventionDayId', sql.Int, conventionDayId);
        }
    );
    return { rowsDeleted: result.rowsAffected?.[0] ?? 0 };
}
/**
 * Return active capacity alert rules for a location (and optional
 * sub-location), joined to the location's capacity so callers don't
 * need a second round-trip to compute percent-based thresholds.
 *
 * A rule with sub_location_id = NULL applies to the location as a whole;
 * a rule with sub_location_id set only applies to counts logged against
 * that specific sub-location.
 *
 * @param {number}      locationTaskId
 * @param {number|null} subLocationId
 * @returns {Promise<Array<{
 *   id:               number,
 *   location_task_id: number,
 *   sub_location_id:  number|null,
 *   threshold_type:   'percent'|'count',
 *   threshold_value:  number,
 *   direction:        'above'|'below',
 *   message_override: string|null,
 *   is_armed:         boolean,
 *   last_sent_at:     Date|null,
 *   capacity:         number|null,
 * }>>}
 */
export async function getActiveCapacityAlertRulesForLocation(locationTaskId, subLocationId) {
    const result = await exec(
        `SELECT   r.id, r.location_task_id, r.sub_location_id, r.threshold_type,
                  r.threshold_value, r.direction,
                  r.message_override, r.is_armed, r.last_sent_at, lt.capacity
         FROM     dbo.capacity_alert_rules r
         JOIN     dbo.locations_tasks lt ON lt.id = r.location_task_id
         WHERE    r.active           = 1
           AND    r.location_task_id = @locationTaskId
           AND    (r.sub_location_id IS NULL OR r.sub_location_id = @subLocationId);`,
        (req) => {
            req.input('locationTaskId', sql.Int, locationTaskId);
            req.input('subLocationId', sql.Int, subLocationId ?? null);
        }
    );
    return (result.recordset || []).map((row) => ({
        ...row,
        is_armed: !!row.is_armed,
    }));
}

/**
 * Minimum time a capacity alert rule must wait before it can fire again,
 * independent of is_armed. is_armed is the primary edge-trigger guard,
 * but the 2026-07-03 incident (an undeployed fix plus corrupted count
 * data produced ~2.5 hours of continuous re-firing) showed the cost of
 * relying on a single mechanism. This cooldown is a second, independent
 * line of defense enforced atomically in the same UPDATE that claims
 * the rule -- see disarmCapacityAlertRule().
 */
const CAPACITY_ALERT_COOLDOWN_MINUTES = 5;

/**
 * Atomically claim a capacity alert rule for firing by flipping it from
 * armed to disarmed. Uses a conditional UPDATE (WHERE is_armed = 1 AND
 * the cooldown window has elapsed) so concurrent evaluations of the
 * same rule -- e.g. overlapping heartbeats while a prior evaluation is
 * still mid-send -- can only have one caller win the race. The loser
 * sees rowsAffected === 0 and must skip sending.
 *
 * The cooldown check is deliberately redundant with is_armed: even if
 * is_armed is somehow true again due to a future bug, this still blocks
 * a resend within CAPACITY_ALERT_COOLDOWN_MINUTES of the last send.
 *
 * @param {number} ruleId
 * @returns {Promise<boolean>} true if this call claimed the rule and should fire
 */
export async function disarmCapacityAlertRule(ruleId) {
    const result = await exec(
        `UPDATE dbo.capacity_alert_rules
         SET    is_armed     = 0,
                last_sent_at = SYSUTCDATETIME(),
                updated_at   = SYSUTCDATETIME()
         WHERE  id           = @ruleId
           AND  is_armed     = 1
           AND  (last_sent_at IS NULL OR last_sent_at <= DATEADD(MINUTE, -@cooldownMinutes, SYSUTCDATETIME()));`,
        (req) => {
            req.input('ruleId', sql.Int, ruleId);
            req.input('cooldownMinutes', sql.Int, CAPACITY_ALERT_COOLDOWN_MINUTES);
        }
    );
    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Re-arm a capacity alert rule (is_armed = 1) once the count has
 * returned to the safe side of its threshold.
 *
 * @param {number} ruleId
 * @returns {Promise<void>}
 */
export async function rearmCapacityAlertRule(ruleId) {
    await exec(
        `UPDATE dbo.capacity_alert_rules
         SET    is_armed   = 1,
                updated_at = SYSUTCDATETIME()
         WHERE  id         = @ruleId;`,
        (req) => {
            req.input('ruleId', sql.Int, ruleId);
        }
    );
}

/**
 * SQL condition: volunteer `volExpr` holds permission `keyParam` in the
 * current department (SESSION_CONTEXT), through an active position or an
 * unexpired individual grant (phase 3d-7). Used to pick
 * message recipients by permission instead of by role (phase 3d-5).
 * Convention admins are not added: a department's messages go to its own
 * members.
 *
 * @param {string} volExpr   SQL expression for the volunteer id, e.g. "v.id".
 * @param {string} keyParam  SQL parameter holding the permission key, e.g. "@permKey".
 * @returns {string}
 */
function holdsPermissionSql(volExpr, keyParam) {
    return `(EXISTS (
        SELECT 1
        FROM   dbo.member_positions mpx
        JOIN   dbo.positions px            ON px.id = mpx.position_id AND px.active = 1
        JOIN   dbo.position_permissions ppx ON ppx.position_id = px.id
        WHERE  mpx.volunteer_id   = ${volExpr}
          AND  mpx.department_id  = CAST(SESSION_CONTEXT(N'department_id') AS INT)
          AND  ppx.permission_key = ${keyParam}
    ) OR EXISTS (
        SELECT 1
        FROM   dbo.member_permissions gx
        WHERE  gx.volunteer_id   = ${volExpr}
          AND  gx.department_id  = CAST(SESSION_CONTEXT(N'department_id') AS INT)
          AND  gx.permission_key = ${keyParam}
          AND  (gx.expires_at IS NULL OR gx.expires_at > SYSUTCDATETIME())
    ))`;
}

/**
 * Ids of the current department's members who hold a permission through
 * their positions (phase 3d-5) or an unexpired individual grant (3d-7).
 *
 * @param {string} permissionKey  src/config/permissions.js key.
 * @returns {Promise<Set<number>>}
 */
export async function getVolunteerIdsWithPermission(permissionKey) {
    const result = await exec(
        `SELECT mp.volunteer_id
         FROM   dbo.member_positions mp
         JOIN   dbo.positions p             ON p.id = mp.position_id AND p.active = 1
         JOIN   dbo.position_permissions pp ON pp.position_id = p.id
         WHERE  mp.department_id  = CAST(SESSION_CONTEXT(N'department_id') AS INT)
           AND  pp.permission_key = @permKey
         UNION
         SELECT g.volunteer_id
         FROM   dbo.member_permissions g
         WHERE  g.department_id  = CAST(SESSION_CONTEXT(N'department_id') AS INT)
           AND  g.permission_key = @permKey
           AND  (g.expires_at IS NULL OR g.expires_at > SYSUTCDATETIME());`,
        (req) => req.input('permKey', sql.NVarChar(64), permissionKey),
    );
    return new Set((result.recordset || []).map((r) => r.volunteer_id));
}

/**
 * True when a volunteer holds a permission through their positions in the
 * current department (phase 3d-5).
 *
 * @param {number} volunteerId
 * @param {string} permissionKey
 * @returns {Promise<boolean>}
 */
export async function volunteerHasPermission(volunteerId, permissionKey) {
    const result = await exec(
        `SELECT CAST(IIF(${holdsPermissionSql('@volunteerId', '@permKey')}, 1, 0) AS BIT) AS has;`,
        (req) => {
            req.input('volunteerId', sql.Int, volunteerId);
            req.input('permKey', sql.NVarChar(64), permissionKey);
        },
    );
    return result.recordset?.[0]?.has === true;
}

/**
 * The people a capacity alert rule notifies (phase 3d-5): active members of
 * the current department who hold any of the rule's positions, have a
 * phone number on file and have agreed to texts (sms_opted_in), like
 * publish and Campaign Center texts.
 *
 * @param {number} ruleId
 * @returns {Promise<Array<{ id: number, firstName: string, lastName: string, phone: string }>>}
 */
export async function getCapacityAlertRecipients(ruleId) {
    const result = await exec(
        `SELECT DISTINCT v.id, v.firstName, v.lastName, v.phone
         FROM   dbo.capacity_alert_positions cap
         JOIN   dbo.positions p          ON p.id = cap.position_id AND p.active = 1
         JOIN   dbo.member_positions mp  ON mp.position_id = p.id
         JOIN   dbo.department_members m
           ON   m.volunteer_id = mp.volunteer_id AND m.department_id = mp.department_id
         JOIN   dbo.volunteer_in v       ON v.id = mp.volunteer_id
         WHERE  cap.rule_id               = @ruleId
           AND  mp.department_id          = CAST(SESSION_CONTEXT(N'department_id') AS INT)
           AND  m.active_current_year     = 1
           AND  v.registration_status     = 'completed'
           AND  v.phone IS NOT NULL
           AND  ISNULL(v.sms_opted_in, 0) = 1
         ORDER BY v.lastName, v.firstName;`,
        (req) => req.input('ruleId', sql.Int, ruleId),
    );
    return result.recordset || [];
}

/**
 * People a capacity alert would skip because their texts are off: for each
 * position in the current department, the active members who hold it and
 * have a phone number but have not agreed to texts (sms_opted_in = 0).
 * Shown beside the rule editor's "Notify" checkboxes.
 *
 * @returns {Promise<Record<number, string[]>>}  position id → names, "First Last"
 */
export async function getCapacityAlertTextsOff() {
    const result = await exec(
        `SELECT mp.position_id, v.firstName, v.lastName
         FROM   dbo.member_positions mp
         JOIN   dbo.positions p          ON p.id = mp.position_id AND p.active = 1
         JOIN   dbo.department_members m
           ON   m.volunteer_id = mp.volunteer_id AND m.department_id = mp.department_id
         JOIN   dbo.volunteer_in v       ON v.id = mp.volunteer_id
         WHERE  mp.department_id          = CAST(SESSION_CONTEXT(N'department_id') AS INT)
           AND  m.active_current_year     = 1
           AND  v.registration_status     = 'completed'
           AND  v.phone IS NOT NULL
           AND  ISNULL(v.sms_opted_in, 0) = 0
         ORDER BY v.lastName, v.firstName;`,
    );
    /** @type {Record<number, string[]>} */
    const out = {};
    for (const r of result.recordset || []) {
        (out[r.position_id] ??= []).push(`${r.firstName || ''} ${r.lastName || ''}`.trim());
    }
    return out;
}

/**
 * Log the outcome of a capacity alert send attempt.
 *
 * @param {{
 *   ruleId:          number,
 *   locationTaskId:  number,
 *   triggeredCount:  number,
 *   recipientCount:  number,
 *   status:          'sent'|'failed',
 *   errorMsg?:       string|null,
 *   runId?:          string|null,   groups this firing's texts in message_deliveries
 * }} data
 * @returns {Promise<void>}
 */
export async function logCapacityAlert(data) {
    await exec(
        `INSERT INTO dbo.capacity_alert_log
             (rule_id, location_task_id, triggered_count, recipient_count, status, error_msg, run_id)
         VALUES
             (@ruleId, @locationTaskId, @triggeredCount, @recipientCount, @status, @errorMsg, @runId);`,
        (req) => {
            req.input('ruleId', sql.Int, data.ruleId);
            req.input('locationTaskId', sql.Int, data.locationTaskId);
            req.input('triggeredCount', sql.Int, data.triggeredCount);
            req.input('recipientCount', sql.Int, data.recipientCount);
            req.input('status', sql.VarChar, data.status);
            req.input('errorMsg', sql.NVarChar, data.errorMsg ?? null);
            req.input('runId', sql.NVarChar(64), data.runId || null);
        }
    );
}

/**
 * Fetch a single location_task row by id (name only — used to build
 * capacity alert message text without a second capacity query).
 *
 * @param {number} id
 * @returns {Promise<{ id: number, name: string } | null>}
 */
export async function getLocationTaskById(id) {
    const result = await exec(
        `SELECT id, name FROM dbo.locations_tasks WHERE id = @id;`,
        (req) => { req.input('id', sql.Int, id); }
    );
    return result.recordset?.[0] ?? null;
}
/**
 * Return all capacity alert rules across all locations, joined to
 * location and sub-location names for display on the management page.
 *
 * @returns {Promise<Array<{
 *   id:                number,
 *   location_task_id:  number,
 *   location_name:     string,
 *   sub_location_id:   number|null,
 *   sub_location_name: string|null,
 *   threshold_type:    string,
 *   threshold_value:   number,
 *   direction:         string,
 *   message_override:  string|null,
 *   is_armed:          boolean,
 *   active:             boolean,
 *   capacity:          number|null,
 *   position_ids:      number[],   positions this rule notifies (phase 3d-5)
 *   position_names:    string,     their names, comma-separated
 * }>>}
 */
export async function getAllCapacityAlertRules() {
    const result = await exec(
        `SELECT   r.id, r.location_task_id, lt.name AS location_name,
                  r.sub_location_id, lsl.name AS sub_location_name,
                  r.threshold_type, r.threshold_value, r.direction,
                  r.message_override, r.is_armed,
                  r.active, lt.capacity,
                  (SELECT STRING_AGG(CAST(cap.position_id AS VARCHAR(12)), ',')
                   FROM   dbo.capacity_alert_positions cap
                   WHERE  cap.rule_id = r.id) AS position_ids_csv,
                  (SELECT STRING_AGG(p.name, ', ') WITHIN GROUP (ORDER BY p.sort_order, p.name)
                   FROM   dbo.capacity_alert_positions cap
                   JOIN   dbo.positions p ON p.id = cap.position_id
                   WHERE  cap.rule_id = r.id) AS position_names
         FROM     dbo.capacity_alert_rules r
         JOIN     dbo.locations_tasks lt ON lt.id = r.location_task_id
         LEFT JOIN dbo.location_sub_locations lsl ON lsl.id = r.sub_location_id
         ORDER BY lt.name, lsl.name;`
    );
    return (result.recordset || []).map(({ position_ids_csv, ...row }) => ({
        ...row,
        is_armed: !!row.is_armed,
        active: !!row.active,
        position_ids: position_ids_csv ? position_ids_csv.split(',').map(Number) : [],
        position_names: row.position_names || '',
    }));
}

/**
 * Create a new capacity alert rule.
 *
 * @param {{
 *   locationTaskId:   number,
 *   subLocationId:    number|null,
 *   thresholdType:    'percent'|'count',
 *   thresholdValue:   number,
 *   direction:        'above'|'below',
 *   positionIds:      number[],   positions to notify (phase 3d-5)
 *   messageOverride?: string|null,
 *   createdBy:        number,
 * }} data
 * @returns {Promise<{ id: number }>}
 */
export async function createCapacityAlertRule(data) {
    const result = await exec(
        `SET XACT_ABORT ON;
         BEGIN TRANSACTION;
         DECLARE @new TABLE (id INT);
         INSERT INTO dbo.capacity_alert_rules
             (location_task_id, sub_location_id, threshold_type, threshold_value,
              direction, message_override, created_by)
         OUTPUT INSERTED.id INTO @new (id)
         VALUES
             (@locationTaskId, @subLocationId, @thresholdType, @thresholdValue,
              @direction, @messageOverride, @createdBy);
         DECLARE @ruleId INT = (SELECT TOP (1) id FROM @new);

         -- The positions this rule notifies (phase 3d-5): only active
         -- positions of the rule's own department are accepted.
         INSERT INTO dbo.capacity_alert_positions (rule_id, position_id, department_id)
         SELECT DISTINCT @ruleId, p.id, p.department_id
         FROM   OPENJSON(@positionIds) j
         JOIN   dbo.positions p ON p.id = TRY_CAST(j.[value] AS INT) AND p.active = 1
         JOIN   dbo.capacity_alert_rules r ON r.id = @ruleId AND r.department_id = p.department_id;
         COMMIT TRANSACTION;
         SELECT @ruleId AS id;`,
        (req) => {
            req.input('positionIds', sql.NVarChar(sql.MAX), JSON.stringify(data.positionIds ?? []));
            req.input('locationTaskId', sql.Int, data.locationTaskId);
            req.input('subLocationId', sql.Int, data.subLocationId ?? null);
            req.input('thresholdType', sql.VarChar, data.thresholdType);
            req.input('thresholdValue', sql.Int, data.thresholdValue);
            req.input('direction', sql.VarChar, data.direction);
            req.input('messageOverride', sql.NVarChar, data.messageOverride ?? null);
            req.input('createdBy', sql.Int, data.createdBy);
        }
    );
    return { id: result.recordset[0].id };
}

/**
 * Update an existing capacity alert rule. Editing a rule resets
 * is_armed to 1 so the new definition starts in a clean, fireable state.
 *
 * @param {number} id
 * @param {{
 *   locationTaskId:   number,
 *   subLocationId:    number|null,
 *   thresholdType:    'percent'|'count',
 *   thresholdValue:   number,
 *   direction:        'above'|'below',
 *   positionIds:      number[],   positions to notify (phase 3d-5); replaces the old list
 *   messageOverride?: string|null,
 *   active:           boolean,
 * }} data
 * @returns {Promise<void>}
 */
export async function updateCapacityAlertRule(id, data) {
    await exec(
        `SET XACT_ABORT ON;
         BEGIN TRANSACTION;
         UPDATE dbo.capacity_alert_rules
         SET    location_task_id = @locationTaskId,
                sub_location_id  = @subLocationId,
                threshold_type   = @thresholdType,
                threshold_value  = @thresholdValue,
                direction        = @direction,
                message_override = @messageOverride,
                active           = @active,
                is_armed         = 1,
                updated_at       = SYSUTCDATETIME()
         WHERE  id               = @id;

         DECLARE @ruleId INT = @id;
         DELETE FROM dbo.capacity_alert_positions WHERE rule_id = @ruleId;

         -- The positions this rule notifies (phase 3d-5): only active
         -- positions of the rule's own department are accepted.
         INSERT INTO dbo.capacity_alert_positions (rule_id, position_id, department_id)
         SELECT DISTINCT @ruleId, p.id, p.department_id
         FROM   OPENJSON(@positionIds) j
         JOIN   dbo.positions p ON p.id = TRY_CAST(j.[value] AS INT) AND p.active = 1
         JOIN   dbo.capacity_alert_rules r ON r.id = @ruleId AND r.department_id = p.department_id;
         COMMIT TRANSACTION;`,
        (req) => {
            req.input('id', sql.Int, id);
            req.input('positionIds', sql.NVarChar(sql.MAX), JSON.stringify(data.positionIds ?? []));
            req.input('locationTaskId', sql.Int, data.locationTaskId);
            req.input('subLocationId', sql.Int, data.subLocationId ?? null);
            req.input('thresholdType', sql.VarChar, data.thresholdType);
            req.input('thresholdValue', sql.Int, data.thresholdValue);
            req.input('direction', sql.VarChar, data.direction);
            req.input('messageOverride', sql.NVarChar, data.messageOverride ?? null);
            req.input('active', sql.Bit, data.active ? 1 : 0);
        }
    );
}

/**
 * Hard-delete a capacity alert rule. Its log rows remain for history
 * (rule_id becomes an orphaned reference — acceptable for an audit log).
 *
 * @param {number} id
 * @returns {Promise<void>}
 */
export async function deleteCapacityAlertRule(id) {
    await exec(
        `DELETE FROM dbo.capacity_alert_rules WHERE id = @id;`,
        (req) => { req.input('id', sql.Int, id); }
    );
}

/**
 * Bulk-set the active flag on multiple capacity alert rules at once, for
 * the management page's checkbox multi-select actions. Also resets
 * is_armed = 1 on every affected row, matching the same-rule behavior in
 * updateCapacityAlertRule() -- any config change re-arms the rule so it
 * doesn't come back active mid-crossing already disarmed.
 *
 * @param {number[]} ids
 * @param {boolean} active
 * @returns {Promise<void>}
 */
export async function bulkSetCapacityAlertRulesActive(ids, active) {
    if (!ids || ids.length === 0) return;
    const idParams = ids.map((_, i) => `@id${i}`).join(', ');
    await exec(
        `UPDATE dbo.capacity_alert_rules
         SET    active     = @active,
                is_armed   = 1,
                updated_at = SYSUTCDATETIME()
         WHERE  id IN (${idParams});`,
        (req) => {
            req.input('active', sql.Bit, active ? 1 : 0);
            ids.forEach((id, i) => req.input(`id${i}`, sql.Int, id));
        }
    );
}

/**
 * Return the most recent capacity alert log entries, newest first, for
 * the management page's send history panel.
 *
 * @param {number} [limit=100]
 * @returns {Promise<Array<{
 *   id:              number,
 *   rule_id:         number,
 *   location_name:   string,
 *   triggered_count: number,
 *   recipient_count: number,
 *   status:          string,
 *   error_msg:       string|null,
 *   sent_at:         Date,
 *   run_id:          string|null,   message_deliveries run (null before tracking)
 * }>>}
 */
export async function getCapacityAlertLog(limit = 100) {
    const result = await exec(
        `SELECT TOP (@limit)
                 l.id, l.rule_id, lt.name AS location_name, l.triggered_count,
                 l.recipient_count, l.status, l.error_msg, l.sent_at, l.run_id
         FROM     dbo.capacity_alert_log l
         JOIN     dbo.locations_tasks lt ON lt.id = l.location_task_id
         ORDER BY l.sent_at DESC;`,
        (req) => { req.input('limit', sql.Int, limit); }
    );
    return result.recordset || [];
}

/**
 * Read the capacity alert kill switch -- a single global flag that, when
 * enabled, stops evaluateCapacityAlerts() from sending ANY alert
 * regardless of individual rules' active/is_armed state. See
 * add_capacity_alert_kill_switch.sql for the motivating incident.
 *
 * @returns {Promise<{ enabled: boolean, enabledBy: number|null, enabledAt: Date|null }>}
 */
export async function getCapacityAlertKillSwitch() {
    const result = await exec(
        `SELECT kill_switch_enabled, kill_switch_enabled_by, kill_switch_enabled_at
         FROM   dbo.capacity_alert_settings
         WHERE  id = 1;`
    );
    const row = result.recordset?.[0];
    return {
        enabled: !!row?.kill_switch_enabled,
        enabledBy: row?.kill_switch_enabled_by ?? null,
        enabledAt: row?.kill_switch_enabled_at ?? null,
    };
}

/**
 * Set the capacity alert kill switch. See getCapacityAlertKillSwitch().
 *
 * @param {boolean} enabled
 * @param {number} userId  volunteer_in.id of whoever flipped it, for the audit trail
 * @returns {Promise<void>}
 */
export async function setCapacityAlertKillSwitch(enabled, userId) {
    await exec(
        `UPDATE dbo.capacity_alert_settings
         SET    kill_switch_enabled    = @enabled,
                kill_switch_enabled_by = @userId,
                kill_switch_enabled_at = SYSUTCDATETIME()
         WHERE  id = 1;`,
        (req) => {
            req.input('enabled', sql.Bit, enabled ? 1 : 0);
            req.input('userId', sql.Int, userId);
        }
    );
}
// ============================================================
// System Variable Lists
// ============================================================

/**
 * Return all active rows for a given category, with parent display_name.
 * Used to populate dropdowns (e.g. sub-location type pickers).
 *
 * @param {string} category  e.g. 'location_classification' | 'location_sub_type'
 * @returns {Promise<Array<{
 *   id:                  number,
 *   category:            string,
 *   display_name:        string,
 *   parent_id:           number | null,
 *   parent_display_name: string | null,
 *   display_order:       number,
 *   active:              boolean,
 * }>>}
 */
export async function getSystemVariableList(category) {
    const result = await exec(
        `SELECT
             svl.id,
             svl.category,
             svl.display_name,
             svl.parent_id,
             p.display_name  AS parent_display_name,
             svl.display_order,
             svl.active
         FROM  dbo.system_variable_lists svl
         LEFT JOIN dbo.system_variable_lists p ON p.id = svl.parent_id
         WHERE svl.category = @category
         ORDER BY svl.display_order ASC, svl.display_name ASC;`,
        (req) => {
            req.input('category', sql.NVarChar(50), category);
        }
    );
    return result.recordset || [];
}

/**
 * Return all rows across all categories, ordered by category then display_order.
 * Used by the System Variables management page.
 *
 * @returns {Promise<Array<{
 *   id:                  number,
 *   category:            string,
 *   display_name:        string,
 *   parent_id:           number | null,
 *   parent_display_name: string | null,
 *   display_order:       number,
 *   active:              boolean,
 * }>>}
 */
export async function getAllSystemVariables() {
    const result = await exec(
        `SELECT
             svl.id,
             svl.category,
             svl.display_name,
             svl.parent_id,
             p.display_name  AS parent_display_name,
             svl.display_order,
             svl.active
         FROM  dbo.system_variable_lists svl
         LEFT JOIN dbo.system_variable_lists p ON p.id = svl.parent_id
         ORDER BY svl.category ASC, svl.display_order ASC, svl.display_name ASC;`,
        () => { }
    );
    return result.recordset || [];
}

/**
 * Insert a new system variable list entry.
 * New entries are active by default.
 *
 * @param {{
 *   category:     string,
 *   displayName:  string,
 *   parentId?:    number | null,
 *   displayOrder?: number,
 * }} data
 * @returns {Promise<number>}  new row id
 */
export async function createSystemVariable(data) {
    const result = await exec(
        `INSERT INTO dbo.system_variable_lists
             (category, display_name, parent_id, display_order)
         OUTPUT INSERTED.id
         VALUES
             (@category, @displayName, @parentId, @displayOrder);`,
        (req) => {
            req.input('category', sql.NVarChar(50), data.category);
            req.input('displayName', sql.NVarChar(100), data.displayName.trim());
            req.input('parentId', sql.Int, data.parentId ?? null);
            req.input('displayOrder', sql.Int, data.displayOrder ?? 0);
        }
    );
    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error('INSERT system_variable_lists did not return id.');
    return id;
}

/**
 * Update an existing system variable list entry.
 *
 * @param {number} id
 * @param {{
 *   displayName:   string,
 *   parentId?:     number | null,
 *   displayOrder?: number,
 *   active:        boolean,
 * }} data
 * @returns {Promise<boolean>}  true if a row was updated
 */
export async function updateSystemVariable(id, data) {
    const result = await exec(
        `UPDATE dbo.system_variable_lists
         SET display_name  = @displayName,
             parent_id     = @parentId,
             display_order = @displayOrder,
             active        = @active
         WHERE id = @id;`,
        (req) => {
            req.input('id', sql.Int, id);
            req.input('displayName', sql.NVarChar(100), data.displayName.trim());
            req.input('parentId', sql.Int, data.parentId ?? null);
            req.input('displayOrder', sql.Int, data.displayOrder ?? 0);
            req.input('active', sql.Bit, data.active ? 1 : 0);
        }
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Check whether a system variable is referenced before deleting it.
 * Returns reference counts; the caller decides whether to block the delete.
 *
 * @param {number} id
 * @returns {Promise<{ locCount: number, subCount: number, childCount: number }>}
 */
export async function checkSystemVariableRefs(id) {
    const result = await exec(
        `SELECT
             (SELECT COUNT(*) FROM dbo.locations_tasks
              WHERE  classification_id = @id)                      AS loc_count,
             (SELECT COUNT(*) FROM dbo.location_sub_locations
              WHERE  sub_type_id       = @id)                      AS sub_count,
             (SELECT COUNT(*) FROM dbo.system_variable_lists
              WHERE  parent_id = @id AND active = 1)               AS child_count;`,
        (req) => { req.input('id', sql.Int, id); }
    );
    const row = result.recordset?.[0] ?? {};
    return {
        locCount: row.loc_count ?? 0,
        subCount: row.sub_count ?? 0,
        childCount: row.child_count ?? 0,
    };
}

/**
 * Hard-delete a system variable list entry.
 * Caller must call checkSystemVariableRefs first and abort if any refs exist.
 *
 * @param {number} id
 * @returns {Promise<boolean>}
 */
export async function deleteSystemVariable(id) {
    const result = await exec(
        `DELETE FROM dbo.system_variable_lists WHERE id = @id;`,
        (req) => { req.input('id', sql.Int, id); }
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

// ============================================================
// Location Classification
// ============================================================

/**
 * Set (or clear) the classification on a location.
 *
 * @param {number}      locationTaskId
 * @param {number|null} classificationId  null to clear
 * @returns {Promise<boolean>}
 */
export async function setLocationClassification(locationTaskId, classificationId) {
    const result = await exec(
        `UPDATE dbo.locations_tasks
         SET classification_id = @classificationId
         WHERE id = @locationTaskId;`,
        (req) => {
            req.input('locationTaskId', sql.Int, locationTaskId);
            req.input('classificationId', sql.Int, classificationId ?? null);
        }
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

// ============================================================
// Location Sub-locations
// ============================================================

/**
 * Return all sub-locations for a location, with sub-type display name.
 * Includes both active and inactive rows so the management UI can show all.
 *
 * @param {number} locationTaskId
 * @returns {Promise<Array<{
 *   id:             number,
 *   location_task_id: number,
 *   name:           string,
 *   sub_type_id:    number | null,
 *   sub_type_name:  string | null,
 *   display_order:  number,
 *   active:         boolean,
 * }>>}
 */
export async function getSubLocationsForLocation(locationTaskId) {
    const result = await exec(
        `SELECT
             lsl.id,
             lsl.location_task_id,
             lsl.name,
             lsl.sub_type_id,
             svl.display_name AS sub_type_name,
             lsl.display_order,
             lsl.active
         FROM  dbo.location_sub_locations lsl
         LEFT JOIN dbo.system_variable_lists svl ON svl.id = lsl.sub_type_id
         WHERE lsl.location_task_id = @locationTaskId
         ORDER BY lsl.display_order ASC, lsl.name ASC;`,
        (req) => {
            req.input('locationTaskId', sql.Int, locationTaskId);
        }
    );
    return result.recordset || [];
}

/**
 * Return only active sub-locations for the tally-page picker.
 *
 * @param {number} locationTaskId
 * @returns {Promise<Array<{ id: number, name: string, sub_type_name: string | null }>>}
 */
export async function getActiveSubLocationsForLocation(locationTaskId) {
    const result = await exec(
        `SELECT
             lsl.id,
             lsl.name,
             svl.display_name AS sub_type_name,
             lsl.display_order
         FROM  dbo.location_sub_locations lsl
         LEFT JOIN dbo.system_variable_lists svl ON svl.id = lsl.sub_type_id
         WHERE lsl.location_task_id = @locationTaskId
           AND lsl.active = 1
         ORDER BY lsl.display_order ASC, lsl.name ASC;`,
        (req) => {
            req.input('locationTaskId', sql.Int, locationTaskId);
        }
    );
    return result.recordset || [];
}

/**
 * Insert a new sub-location.
 *
 * @param {{
 *   locationTaskId: number,
 *   name:           string,
 *   subTypeId?:     number | null,
 *   displayOrder?:  number,
 * }} data
 * @returns {Promise<number>}  new row id
 */
export async function createSubLocation(data) {
    const result = await exec(
        `INSERT INTO dbo.location_sub_locations
             (location_task_id, name, sub_type_id, display_order)
         OUTPUT INSERTED.id
         VALUES
             (@locationTaskId, @name, @subTypeId, @displayOrder);`,
        (req) => {
            req.input('locationTaskId', sql.Int, data.locationTaskId);
            req.input('name', sql.NVarChar(100), data.name.trim());
            req.input('subTypeId', sql.Int, data.subTypeId ?? null);
            req.input('displayOrder', sql.Int, data.displayOrder ?? 0);
        }
    );
    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error('INSERT location_sub_locations did not return id.');
    return id;
}

/**
 * Update an existing sub-location.
 *
 * @param {number} id
 * @param {{
 *   name:          string,
 *   subTypeId?:    number | null,
 *   displayOrder?: number,
 *   active:        boolean,
 * }} data
 * @returns {Promise<boolean>}
 */
export async function updateSubLocation(id, data) {
    const result = await exec(
        `UPDATE dbo.location_sub_locations
         SET name          = @name,
             sub_type_id   = @subTypeId,
             display_order = @displayOrder,
             active        = @active
         WHERE id = @id;`,
        (req) => {
            req.input('id', sql.Int, id);
            req.input('name', sql.NVarChar(100), data.name.trim());
            req.input('subTypeId', sql.Int, data.subTypeId ?? null);
            req.input('displayOrder', sql.Int, data.displayOrder ?? 0);
            req.input('active', sql.Bit, data.active ? 1 : 0);
        }
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Delete a sub-location.
 * parking_counts rows that referenced it will have sub_location_id set to NULL
 * via the ON DELETE SET NULL FK constraint — count data is preserved.
 *
 * @param {number} id
 * @returns {Promise<boolean>}
 */
export async function deleteSubLocation(id) {
    const result = await exec(
        `DELETE FROM dbo.location_sub_locations WHERE id = @id;`,
        (req) => { req.input('id', sql.Int, id); }
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Bulk-update display_order for a location's sub-locations.
 * orderedIds is the desired sequence; index 0 gets display_order 0, etc.
 * Only updates rows belonging to the given location (prevents cross-location tampering).
 *
 * @param {number}   locationTaskId
 * @param {number[]} orderedIds  sub-location IDs in the desired order
 * @returns {Promise<void>}
 */
export async function reorderSubLocations(locationTaskId, orderedIds) {
    for (let i = 0; i < orderedIds.length; i++) {
        await exec(
            `UPDATE dbo.location_sub_locations
             SET display_order = @order
             WHERE id = @id AND location_task_id = @locationTaskId;`,
            (req) => {
                req.input('id', sql.Int, orderedIds[i]);
                req.input('order', sql.Int, i);
                req.input('locationTaskId', sql.Int, locationTaskId);
            }
        );
    }
}

// ================================================================
// LESSONS LEARNED
// ================================================================

/**
 * Return distinct convention years available for the year selector,
 * derived from convention_days, ordered descending.
 *
 * @returns {Promise<number[]>}
 */
export async function getLessonsLearnedYears() {
    const result = await exec(
        `SELECT DISTINCT YEAR(cd.convention_date) AS year
         FROM   dbo.convention_days cd
         WHERE  cd.convention_date IS NOT NULL
         ORDER  BY year DESC;`,
        () => { }
    );
    return (result.recordset || []).map((r) => r.year);
}

/**
 * Return active lesson-department entries from system_variable_lists,
 * ordered by display_order then display_name.
 *
 * @returns {Promise<Array<{ id: number, display_name: string }>>}
 */
export async function getLessonsLearnedDepartments() {
    const result = await exec(
        `SELECT id, display_name
         FROM   dbo.system_variable_lists
         WHERE  category = N'lesson-department'
           AND  active   = 1
         ORDER  BY display_order ASC, display_name ASC;`,
        () => { }
    );
    return result.recordset || [];
}

/**
 * Return lessons optionally filtered by year and status.
 * status can be a single value ('published') or comma-separated
 * ('submitted,approved') — the function splits and uses IN.
 *
 * @param {{
 *   year?:   number | null,
 *   status?: string | null,
 * }} filters
 * @returns {Promise<object[]>}
 */
export async function getLessonsLearned({ year = null, status = null, archivedOnly = false, audience = null } = {}) {
    const statusList = status
        ? status.split(',').map((s) => `'${s.trim().replace(/'/g, '')}'`).join(', ')
        : null;

    const archivedFilter = archivedOnly
        ? 'll.archived = 1'
        : 'll.archived = 0';

    // Flags are not complementary — a both-flagged lesson appears under either
    // filter, so these are inclusive tests rather than an either/or split.
    const audienceFilter = audience === 'internal' ? ' AND ll.is_internal  = 1'
        : audience === 'committee' ? ' AND ll.is_committee = 1'
            : '';


    const result = await exec(
        `SELECT
             ll.id,
             ll.year,
             ll.about_department_id                AS department_id,
             svl.display_name                      AS department_name,
             ll.department_other,
             ll.notes,
             ll.overseer_comments,
             ll.status,
             ll.archived,
             ll.archived_by,
             CASE WHEN ll.archived_by IS NULL THEN NULL
                  ELSE ISNULL(arb.firstName + ' ' + arb.lastName, N'(another department)') END AS archived_by_name,
             ll.archived_at,
             ll.submitted_by,
             CASE WHEN ll.submitted_by IS NULL THEN NULL
                  ELSE ISNULL(sb.firstName + ' ' + sb.lastName, N'(another department)') END AS submitted_by_name,
             ll.submitted_at,
             ll.approved_by,
             CASE WHEN ll.approved_by IS NULL THEN NULL
                  ELSE ISNULL(ab.firstName + ' ' + ab.lastName, N'(another department)') END AS approved_by_name,
             ll.approved_at,
             ll.published_by,
             CASE WHEN ll.published_by IS NULL THEN NULL
                  ELSE ISNULL(pb.firstName + ' ' + pb.lastName, N'(another department)') END AS published_by_name,
             ll.published_at,
             ll.is_internal,
             ll.is_committee,
             (SELECT COUNT(*) FROM dbo.lessons_learned_photos llp
              WHERE llp.lesson_id = ll.id
                AND llp.department_id = ll.department_id) AS photo_count
         FROM  dbo.lessons_learned ll
         LEFT JOIN dbo.volunteer_in sb  ON sb.id = ll.submitted_by
         LEFT JOIN dbo.system_variable_lists svl ON svl.id = ll.about_department_id
         LEFT JOIN dbo.volunteer_in ab  ON ab.id = ll.approved_by
         LEFT JOIN dbo.volunteer_in pb  ON pb.id = ll.published_by
         LEFT JOIN dbo.volunteer_in arb ON arb.id = ll.archived_by
         WHERE ll.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
           AND (@year   IS NULL OR ll.year = @year)
           AND ${archivedFilter}
           AND (${statusList ? `ll.status IN (${statusList})` : '1=1'})${audienceFilter}
         ORDER BY ll.submitted_at DESC;`,
        (req) => {
            req.input('year', sql.Int, year ?? null);
        }
    );
    return result.recordset || [];
}

/**
 * Return a single lesson by id with all join columns.
 *
 * @param {number} id
 * @returns {Promise<object | null>}
 */
export async function getLessonById(id) {
    const result = await exec(
        `SELECT
             ll.id,
             ll.year,
             ll.about_department_id                AS department_id,
             svl.display_name                      AS department_name,
             ll.department_other,
             ll.notes,
             ll.overseer_comments,
             ll.status,
             ll.archived,
             ll.archived_by,
             CASE WHEN ll.archived_by IS NULL THEN NULL
                  ELSE ISNULL(arb.firstName + ' ' + arb.lastName, N'(another department)') END AS archived_by_name,
             ll.archived_at,
             ll.submitted_by,
             CASE WHEN ll.submitted_by IS NULL THEN NULL
                  ELSE ISNULL(sb.firstName + ' ' + sb.lastName, N'(another department)') END AS submitted_by_name,
             ll.submitted_at,
             ll.approved_by,
             CASE WHEN ll.approved_by IS NULL THEN NULL
                  ELSE ISNULL(ab.firstName + ' ' + ab.lastName, N'(another department)') END AS approved_by_name,
             ll.approved_at,
             ll.published_by,
             CASE WHEN ll.published_by IS NULL THEN NULL
                  ELSE ISNULL(pb.firstName + ' ' + pb.lastName, N'(another department)') END AS published_by_name,
             ll.published_at,
             ll.is_internal,
             ll.is_committee
         FROM  dbo.lessons_learned ll
         LEFT JOIN dbo.volunteer_in sb  ON sb.id = ll.submitted_by
         LEFT JOIN dbo.system_variable_lists svl ON svl.id = ll.about_department_id
         LEFT JOIN dbo.volunteer_in ab  ON ab.id = ll.approved_by
         LEFT JOIN dbo.volunteer_in pb  ON pb.id = ll.published_by
         LEFT JOIN dbo.volunteer_in arb ON arb.id = ll.archived_by
         WHERE ll.id = @id
           AND ll.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT);`,
        (req) => { req.input('id', sql.Int, id); }
    );
    return result.recordset?.[0] || null;
}

/**
 * Archive or unarchive a lesson.
 * The lesson's status (submitted/approved/published) is preserved intact;
 * only the archived flag and audit fields change.
 *
 * @param {number}  id
 * @param {boolean} archived  true = archive, false = unarchive
 * @param {number}  userId
 * @returns {Promise<void>}
 */
export async function setLessonArchived(id, archived, userId) {
    await exec(
        `UPDATE dbo.lessons_learned
         SET archived    = @archived,
             archived_by = CASE WHEN @archived = 1 THEN @userId ELSE NULL END,
             archived_at = CASE WHEN @archived = 1 THEN SYSUTCDATETIME() ELSE NULL END
         WHERE id = @id
           AND department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT);`,
        (req) => {
            req.input('id', sql.Int, id);
            req.input('archived', sql.Bit, archived ? 1 : 0);
            req.input('userId', sql.Int, userId);
        }
    );
}

/**
 * Set the audience flags for a lesson.
 *
 * At least one flag must be true — CK_ll_audience rejects the update
 * otherwise, so callers should validate before calling to return a useful
 * message rather than a constraint violation.
 *
 * @param {number}  id
 * @param {boolean} isInternal   Internal to the department.
 * @param {boolean} isCommittee  Goes to the committee with the operating plan.
 * @returns {Promise<void>}
 */
export async function setLessonFlags(id, isInternal, isCommittee) {
    await exec(
        `UPDATE dbo.lessons_learned
         SET is_internal  = @isInternal,
             is_committee = @isCommittee
         WHERE id = @id
           AND department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT);`,
        (req) => {
            req.input('id', sql.Int, id);
            req.input('isInternal', sql.Bit, isInternal ? 1 : 0);
            req.input('isCommittee', sql.Bit, isCommittee ? 1 : 0);
        }
    );
}

/**
 * Move a lesson backwards in the workflow, clearing the audit stamps for every
 * stage at or above the target so the record cannot claim an approval or
 * publication it no longer holds.
 *
 *   published → approved   clears published_by / published_at
 *   approved  → submitted  clears approved_by / approved_at and the published pair
 *
 * The original approver is preserved when reverting to 'approved' — only the
 * publication is undone.
 *
 * @param {number} id
 * @param {'approved'|'submitted'} status  Stage to revert to.
 * @returns {Promise<void>}
 */
export async function revertLessonStatus(id, status) {
    const clearApproved = status === 'submitted'
        ? 'approved_by = NULL, approved_at = NULL,'
        : '';

    await exec(
        `UPDATE dbo.lessons_learned
         SET status       = @status,
             ${clearApproved}
             published_by = NULL,
             published_at = NULL
         WHERE id = @id
           AND department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT);`,
        (req) => {
            req.input('id', sql.Int, id);
            req.input('status', sql.NVarChar(20), status);
        }
    );
}

/**
 * Return all photo records for a lesson, ordered by upload time.
 *
 * @param {number} lessonId
 * @returns {Promise<Array<{ id: number, blob_name: string, original_filename: string, uploaded_at: Date }>>}
 */
export async function getLessonPhotos(lessonId) {
    const result = await exec(
        `SELECT id, lesson_id, blob_name, original_filename, uploaded_by, uploaded_at
         FROM   dbo.lessons_learned_photos
         WHERE  lesson_id = @lessonId
           AND  department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
         ORDER  BY uploaded_at ASC;`,
        (req) => { req.input('lessonId', sql.Int, lessonId); }
    );
    return result.recordset || [];
}

/**
 * Insert a new lesson record.
 *
 * @param {{
 *   year:             number,
 *   departmentId:     number | null,
 *   departmentOther:  string | null,
 *   notes:            string,
 *   submittedBy:      number,
 * }} data
 * @returns {Promise<number>} New lesson id.
 */
export async function createLesson(data) {
    const result = await exec(
        `INSERT INTO dbo.lessons_learned
             (year, about_department_id, department_other, notes, submitted_by)
         OUTPUT INSERTED.id
         VALUES
             (@year, @departmentId, @departmentOther, @notes, @submittedBy);`,
        (req) => {
            req.input('year', sql.Int, data.year);
            req.input('departmentId', sql.Int, data.departmentId ?? null);
            req.input('departmentOther', sql.NVarChar(100), data.departmentOther ?? null);
            req.input('notes', sql.NVarChar(sql.MAX), data.notes);
            req.input('submittedBy', sql.Int, data.submittedBy);
        }
    );
    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error('INSERT lessons_learned did not return id.');
    return id;
}

/**
 * Update editable fields on a lesson.
 *
 * @param {number} id
 * @param {{
 *   year:             number,
 *   departmentId:     number | null,
 *   departmentOther:  string | null,
 *   notes:            string,
 *   overseerComments: string | null,
 * }} data
 * @returns {Promise<void>}
 */
export async function updateLesson(id, data) {
    await exec(
        `UPDATE dbo.lessons_learned
         SET year                = @year,
             about_department_id = @departmentId,
             department_other    = @departmentOther,
             notes               = @notes,
             overseer_comments   = @overseerComments
         WHERE id = @id
           AND department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT);`,
        (req) => {
            req.input('id', sql.Int, id);
            req.input('year', sql.Int, data.year);
            req.input('departmentId', sql.Int, data.departmentId ?? null);
            req.input('departmentOther', sql.NVarChar(100), data.departmentOther ?? null);
            req.input('notes', sql.NVarChar(sql.MAX), data.notes);
            req.input('overseerComments', sql.NVarChar(sql.MAX), data.overseerComments ?? null);
        }
    );
}

/**
 * Advance a lesson to 'approved' or 'published' status, recording who
 * performed the action and when.
 *
 * @param {number} id
 * @param {'approved' | 'published'} status
 * @param {number} userId
 * @returns {Promise<void>}
 */
export async function setLessonStatus(id, status, userId) {
    const approvedFields = status === 'approved' ? `approved_by  = @userId, approved_at  = SYSUTCDATETIME(),` : '';
    const publishedFields = status === 'published' ? `published_by = @userId, published_at = SYSUTCDATETIME(),` : '';
    await exec(
        `UPDATE dbo.lessons_learned
         SET status = @status,
             ${approvedFields}
             ${publishedFields}
             submitted_by = submitted_by
         WHERE id = @id
           AND department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT);`,
        (req) => {
            req.input('id', sql.Int, id);
            req.input('status', sql.NVarChar(20), status);
            req.input('userId', sql.Int, userId);
        }
    );
}

/**
 * Promote a set of approved lessons to published in a single statement.
 *
 * Only rows that are still 'approved', unarchived, and in the given year are
 * touched, so a stale selection in the browser can never republish a lesson or
 * pull one in from another year. The id array travels as JSON and is expanded
 * with OPENJSON — a TVP would require a CREATE TYPE, which this schema avoids.
 *
 * @param {number[]} ids     Lesson ids to publish.
 * @param {number}   year    Convention year the ids must belong to.
 * @param {number}   userId  Volunteer id recorded as published_by.
 * @returns {Promise<number>} Count of rows actually updated.
 */
export async function publishLessonsBulk(ids, year, userId) {
    if (!Array.isArray(ids) || ids.length === 0) return 0;

    const result = await exec(
        `UPDATE ll
         SET    ll.status       = 'published',
                ll.published_by = @userId,
                ll.published_at = SYSUTCDATETIME()
         FROM   dbo.lessons_learned ll
         JOIN   OPENJSON(@ids) WITH (id INT '$') j ON j.id = ll.id
         WHERE  ll.status   = 'approved'
           AND  ll.archived = 0
           AND  ll.year     = @year
           AND  ll.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT);`,
        (req) => {
            req.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids));
            req.input('year', sql.Int, year);
            req.input('userId', sql.Int, userId);
        }
    );

    return Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
}

/**
 * Insert a photo attachment record for a lesson.
 *
 * @param {number} lessonId
 * @param {string} blobName
 * @param {string} originalFilename
 * @param {number} uploadedBy
 * @returns {Promise<number>} New photo record id.
 */
export async function addLessonPhotoRecord(lessonId, blobName, originalFilename, uploadedBy) {
    const result = await exec(
        `INSERT INTO dbo.lessons_learned_photos
             (lesson_id, blob_name, original_filename, uploaded_by)
         OUTPUT INSERTED.id
         VALUES
             (@lessonId, @blobName, @originalFilename, @uploadedBy);`,
        (req) => {
            req.input('lessonId', sql.Int, lessonId);
            req.input('blobName', sql.NVarChar(500), blobName);
            req.input('originalFilename', sql.NVarChar(260), originalFilename);
            req.input('uploadedBy', sql.Int, uploadedBy);
        }
    );
    const id = result.recordset?.[0]?.id;
    if (!id) throw new Error('INSERT lessons_learned_photos did not return id.');
    return id;
}

/**
 * Delete a photo attachment record by id.
 * ON DELETE CASCADE on lessons_learned_photos handles cascaded deletes
 * when a lesson is deleted; this function handles individual photo removal.
 *
 * @param {number} photoId
 * @returns {Promise<boolean>}
 */
export async function deleteLessonPhotoRecord(photoId) {
    const result = await exec(
        `DELETE FROM dbo.lessons_learned_photos
         WHERE id = @id
           AND department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT);`,
        (req) => { req.input('id', sql.Int, photoId); }
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Permanently delete a lesson row.
 *
 * Photo rows in lessons_learned_photos are removed by the ON DELETE CASCADE on
 * FK_llp_lesson. Callers MUST delete the underlying blobs BEFORE calling this —
 * once the photo rows are gone the blob names are unrecoverable and the files
 * orphan in the lessons-learned container with no way to identify them.
 *
 * @param {number} id
 * @returns {Promise<boolean>} True if a row was deleted.
 */
export async function deleteLesson(id) {
    const result = await exec(
        `DELETE FROM dbo.lessons_learned
         WHERE id = @id
           AND department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT);`,
        (req) => { req.input('id', sql.Int, id); }
    );
    const affected = Array.isArray(result.rowsAffected)
        ? result.rowsAffected.reduce((s, n) => s + n, 0)
        : result.rowsAffected || 0;
    return affected > 0;
}

/**
 * Upsert the published report record for a convention year.
 * Called after PDF generation succeeds; one row per year per department
 * (the key is year + department_id).
 *
 * @param {number} year
 * @param {string} blobName
 * @param {string} shareUrl
 * @param {number} publishedBy
 * @returns {Promise<void>}
 */
export async function upsertLessonsLearnedReport(year, blobName, shareUrl, publishedBy) {
    await exec(
        `MERGE dbo.lessons_learned_reports AS target
         USING (SELECT @year AS year, CAST(SESSION_CONTEXT(N'department_id') AS INT) AS department_id) AS source
            ON target.year = source.year
           AND target.department_id = source.department_id
         WHEN MATCHED THEN
             UPDATE SET blob_name    = @blobName,
                        share_url    = @shareUrl,
                        published_by = @publishedBy,
                        published_at = SYSUTCDATETIME()
         WHEN NOT MATCHED THEN
             INSERT (year, department_id, blob_name, share_url, published_by)
             VALUES (@year, source.department_id, @blobName, @shareUrl, @publishedBy);`,
        (req) => {
            req.input('year', sql.Int, year);
            req.input('blobName', sql.NVarChar(500), blobName);
            req.input('shareUrl', sql.NVarChar(2000), shareUrl);
            req.input('publishedBy', sql.Int, publishedBy);
        }
    );
}

/**
 * Return the published report record for a convention year, or null if none.
 * Includes a count of published lessons for that year.
 *
 * @param {number} year
 * @returns {Promise<{
 *   year:               number,
 *   blob_name:          string,
 *   share_url:          string,
 *   published_by:       number,
 *   published_at:       Date,
 *   published_by_name:  string,
 *   lesson_count:       number,
 * } | null>}
 */
export async function getLessonsLearnedReport(year) {
    const result = await exec(
        `SELECT llr.year, llr.blob_name, llr.share_url, llr.published_by,
                llr.published_at,
                ISNULL(v.firstName + ' ' + v.lastName, N'(another department)') AS published_by_name,
                (SELECT COUNT(*) FROM dbo.lessons_learned ll
                 WHERE  ll.year = llr.year AND ll.status = 'published'
                   AND  ll.department_id = llr.department_id) AS lesson_count
         FROM   dbo.lessons_learned_reports llr
         LEFT JOIN dbo.volunteer_in v ON v.id = llr.published_by
         WHERE  llr.year = @year
           AND  llr.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT);`,
        (req) => { req.input('year', sql.Int, year); }
    );
    return result.recordset?.[0] || null;
}

// ================================================================
// CONVENTION YEARS
// ================================================================

/**
 * Return the convention year currently marked active, or null if none.
 * Callers should use getActiveYear() in lib/conventionYear.js, which caches
 * this per environment.
 *
 * @returns {Promise<number|null>}
 */
export async function getActiveConventionYear() {
    const result = await exec(
        `SELECT TOP (1) year
         FROM   dbo.convention_years
         WHERE  status = 'active';`,
        () => {}
    );
    return result.recordset?.[0]?.year ?? null;
}

/**
 * Return one convention_years row, or null when the year has none.
 *
 * @param {number} year
 * @returns {Promise<{
 *   year:       number,
 *   status:     'active'|'closed',
 *   first_date: Date|null,
 *   last_date:  Date|null,
 *   started_by: number|null,
 *   started_at: Date,
 *   closed_by:  number|null,
 *   closed_at:  Date|null,
 * } | null>}
 */
export async function getConventionYearRow(year) {
    const result = await exec(
        `SELECT year, status, first_date, last_date,
                started_by, started_at, closed_by, closed_at
         FROM   dbo.convention_years
         WHERE  year = @year;`,
        (req) => { req.input('year', sql.Int, year); }
    );
    return result.recordset?.[0] ?? null;
}

/**
 * The crews a volunteer is on in the current department, with the names
 * and colours set on crew setup (3.2.1, TODO #16 — shown on My Account,
 * the dashboard and My Schedule). Since 3.3.0 membership is volunteer_crews
 * (department-scoped by RLS). Inactive crews are left out.
 *
 * @param {number} volunteerId
 * @returns {Promise<Array<{ key: string, name: string, color: string|null,
 *   icon: string|null }>>}
 */
export async function getVolunteerCrews(volunteerId) {
    const result = await exec(
        `SELECT sc.dept_key, sc.name, sc.color, sc.icon
         FROM   dbo.volunteer_crews vc
         JOIN   dbo.scheduler_categories sc ON sc.id = vc.category_id
         WHERE  vc.volunteer_id = @volunteerId
           AND  sc.active = 1
         ORDER  BY sc.sort_order, sc.name;`,
        (req) => { req.input('volunteerId', sql.Int, volunteerId); }
    );
    return (result.recordset || []).map((r) => ({
        key: r.dept_key,
        name: r.name,
        color: r.color || null,
        icon: normalizeIconName(r.icon),
    }));
}

/**
 * The closed convention year just before `year` (the year whose rollover
 * snapshot holds "last year's" replies), or null when there is none yet —
 * e.g. while 2026 is the first year in the table (3.2.0).
 *
 * @param {number} year Usually the active year.
 * @returns {Promise<number|null>}
 */
export async function getPreviousConventionYear(year) {
    const result = await exec(
        `SELECT MAX(year) AS year
         FROM   dbo.convention_years
         WHERE  year < @year AND status = 'closed';`,
        (req) => { req.input('year', sql.Int, year); }
    );
    return result.recordset?.[0]?.year ?? null;
}

/**
 * Every convention year up to and including `year`, newest first — for
 * pickers that reach back into closed years (3.2.0: Campaign Center's
 * "Start from a past campaign").
 *
 * @param {number} year Usually the active year.
 * @returns {Promise<number[]>}
 */
export async function getConventionYearsUpTo(year) {
    const result = await exec(
        `SELECT year
         FROM   dbo.convention_years
         WHERE  year <= @year
         ORDER  BY year DESC;`,
        (req) => { req.input('year', sql.Int, year); }
    );
    return (result.recordset || []).map((r) => r.year);
}

// ─────────────────────────────────────────────────────────────
// CONVENTION VENUE AND TIME ZONE (convention_time_zone.sql)
// ─────────────────────────────────────────────────────────────

/**
 * The active convention year's time zone (IANA name), or null when there is
 * no active year. Read by lib/conventionTime.js (cached there).
 *
 * @returns {Promise<string|null>}
 */
export async function getActiveConventionTimeZone() {
    const result = await exec(
        `SELECT TOP (1) time_zone
         FROM   dbo.convention_years
         WHERE  status = 'active'
         ORDER BY year DESC;`,
        () => {}
    );
    return result.recordset?.[0]?.time_zone ?? null;
}

/**
 * The active convention year's venue and time zone (3.3.2, for the
 * dashboard weather). Null when there is no active year.
 *
 * @returns {Promise<{ year: number, city: string|null, state: string|null,
 *   zip: string|null, timeZone: string|null }|null>}
 */
export async function getActiveConventionVenue() {
    const result = await exec(
        `SELECT TOP (1) year, venue_city, venue_state, venue_zip, time_zone
         FROM   dbo.convention_years
         WHERE  status = 'active'
         ORDER BY year DESC;`,
        () => {}
    );
    const r = result.recordset?.[0];
    if (!r) return null;
    return {
        year: r.year,
        city: r.venue_city || null,
        state: r.venue_state || null,
        zip: r.venue_zip || null,
        timeZone: r.time_zone || null,
    };
}

/**
 * One convention year's venue and time zone, with who last set it.
 *
 * @param {number} year
 * @returns {Promise<{
 *   year: number, venue_city: string|null, venue_state: string|null,
 *   venue_zip: string|null, time_zone: string,
 *   time_zone_source: 'city'|'manual'|null,
 *   time_zone_set_at: Date|null, set_by_name: string|null,
 * }|null>}  null when the year has no row
 */
export async function getConventionVenue(year) {
    const result = await exec(
        `SELECT cy.year, cy.venue_city, cy.venue_state, cy.venue_zip,
                cy.time_zone, cy.time_zone_source, cy.time_zone_set_at,
                NULLIF(LTRIM(RTRIM(CONCAT(v.firstName, ' ', v.lastName))), '') AS set_by_name
         FROM   dbo.convention_years cy
         LEFT JOIN dbo.volunteer_in v ON v.id = cy.time_zone_set_by
         WHERE  cy.year = @year;`,
        (req) => { req.input('year', sql.Int, year); }
    );
    return result.recordset?.[0] ?? null;
}

/**
 * Save one convention year's venue and time zone.
 *
 * @param {{
 *   year:      number,
 *   city:      string|null,
 *   state:     string|null,
 *   zip:       string|null,
 *   timeZone:  string,            IANA name, already validated
 *   source:    'city'|'manual',
 *   setBy:     number,            volunteer_in.id
 * }} v
 * @returns {Promise<boolean>}  false when the year has no row
 */
export async function setConventionVenue(v) {
    const result = await exec(
        `UPDATE dbo.convention_years
         SET    venue_city = @city, venue_state = @state, venue_zip = @zip,
                time_zone = @tz, time_zone_source = @source,
                time_zone_set_by = @setBy, time_zone_set_at = SYSUTCDATETIME()
         WHERE  year = @year;`,
        (req) => {
            req.input('year', sql.Int, v.year);
            req.input('city', sql.NVarChar(100), v.city || null);
            req.input('state', sql.NVarChar(50), v.state || null);
            req.input('zip', sql.VarChar(10), v.zip || null);
            req.input('tz', sql.VarChar(64), v.timeZone);
            req.input('source', sql.VarChar(10), v.source);
            req.input('setBy', sql.Int, v.setBy);
        }
    );
    return (result.rowsAffected?.[0] ?? 0) > 0;
}

/**
 * Count rendezvous points that still reference a photo blob.
 *
 * Rendezvous points copied forward by a year rollover share the original
 * photo blob, so a blob may only be deleted once nothing references it.
 * Call after the row being changed or deleted has been updated.
 *
 * @param {string} blobName
 * @returns {Promise<number>}
 */
export async function countRendezvousPhotoRefs(blobName) {
    const result = await exec(
        `SELECT COUNT(*) AS refs
         FROM   dbo.shift_rendezvous_points
         WHERE  photo_blob_name = @blobName;`,
        (req) => { req.input('blobName', sql.NVarChar(255), blobName); }
    );
    return result.recordset?.[0]?.refs ?? 0;
}

/**
 * Start a new convention year. Runs as ONE transaction (XACT_ABORT ON):
 * either everything below happens or nothing does.
 *
 *  1. Snapshot every volunteer's `fromYear` status into
 *     volunteer_year_status: active flag, most recent response to a
 *     `fromYear` recruitment campaign (any campaign that asked for a
 *     response if none were flagged), Decently export/import stamps.
 *     1b (3.18.0). Copy crew membership (volunteer_crews) into
 *     volunteer_year_crews for `fromYear` — crews are not reset, so this
 *     is the only record of who was on which crew that year.
 *  2. Reset volunteer_in: active_current_year, decently_exported and
 *     decently_import all back to 0.
 *  3. Close `fromYear`; insert `toYear` as the active year.
 *  4. Create a convention day for each picked date (no program times).
 *     Each date is matched to the `fromYear` day the same number of days
 *     before the last convention day; a matched day lends its label and
 *     schedulable flag, an unmatched one is labelled with its weekday.
 *     Dates that already exist in `toYear` are left alone.
 *  5. carryLocations — copy Locations & Tasks with their sub-locations
 *     and capacity alert rules (rules re-armed). Skipped if `toYear`
 *     already has locations.
 *  6. carryStructure — copy sessions, shifts (SMS codes included),
 *     schedule assignments (re-pointed at the `toYear` locations) and
 *     rendezvous points into each matched day, and copy the shift alert
 *     schedules with their fire dates moved by the same number of days
 *     the convention moved.
 *  7. resetSigns — every sign attachment back to 'planned'.
 *  8. Access reset (multi-department phase 3d-7f): snapshot positions,
 *     grants in force and oversight-structure names into the history
 *     tables; archive shared counting accounts; everyone goes back to
 *     their department's default position and loses their individual
 *     grants, except the positions and grants in `keepPositions` /
 *     `keepGrants` (picked on the rollover prompt; the route only allows
 *     Oversight-tier and department-admin items); oversight-structure
 *     names are cleared (the boxes stay). Removals are logged as 'year-reset'.
 *  9. Congregations (3.27.0): every one becomes not attending, remembering
 *     which were, and the new year's list is waited for. Volunteers keep the
 *     congregation on their record.
 *
 * Errors raised on purpose (err.number):
 *   50001 — `fromYear` is no longer the active year (someone else rolled over).
 *   50002 — `toYear` already exists in convention_years.
 *
 * @param {{
 *   fromYear:       number,
 *   toYear:         number,
 *   dates:          string[],  ISO "YYYY-MM-DD", already validated
 *   carryLocations: boolean,
 *   carryStructure: boolean,
 *   resetSigns:     boolean,
 *   startedBy:      number,    volunteer_in.id of the admin
 *   editedBy:       string,    name stamped on reset volunteer rows
 *   keepPositions?: Array<{ volunteerId: number, positionId: number }>,
 *   keepGrants?:    Array<{ volunteerId: number, departmentId: number, key: string }>,
 * }} opts
 * @returns {Promise<{
 *   positionsSnapshotted:  number,
 *   peopleReset:           number,
 *   positionsKept:         number,
 *   grantsRemoved:         number,
 *   grantsKept:            number,
 *   countingArchived:      number,
 *   oversightCleared:      number,
 *   volunteersSnapshotted: number,
 *   crewsSnapshotted:      number,
 *   volunteersReset:       number,
 *   daysCreated:           number,
 *   daysAlreadyExisted:    number,
 *   daysWithStructure:     number,
 *   locationsCopied:       number,
 *   locationsSkipped:      boolean,
 *   subLocationsCopied:    number,
 *   capacityRulesCopied:   number,
 *   sessionsCopied:        number,
 *   shiftsCopied:          number,
 *   assignmentsCopied:     number,
 *   assignmentsSkipped:    number,
 *   rendezvousCopied:      number,
 *   alertSchedulesCopied:  number,
 *   signsReset:            number,
 *   congregationsCleared:  number,
 * }>}
 */
export async function startConventionYear(opts) {
    const result = await exec(
        `
SET NOCOUNT ON;
SET XACT_ABORT ON;
BEGIN TRANSACTION;

-- ── Guards ─────────────────────────────────────────────────────────
DECLARE @active INT = (
    SELECT year FROM dbo.convention_years WITH (UPDLOCK, HOLDLOCK)
    WHERE  status = 'active'
);
IF @active IS NULL OR @active <> @fromYear
    THROW 50001, 'The active convention year has changed. Reload the page and try again.', 1;
IF EXISTS (SELECT 1 FROM dbo.convention_years WHERE year = @toYear)
    THROW 50002, 'That convention year has already been started.', 1;

-- ── Picked dates and their matching fromYear day ───────────────────
DECLARE @newDays TABLE (
    convention_date DATE PRIMARY KEY,
    source_day_id   INT NULL,
    new_day_id      INT NULL,
    existed         BIT NOT NULL DEFAULT 0
);
INSERT INTO @newDays (convention_date)
SELECT DISTINCT CAST([value] AS DATE) FROM OPENJSON(@datesJson);

DECLARE @newFirst DATE = (SELECT MIN(convention_date) FROM @newDays);
DECLARE @newLast  DATE = (SELECT MAX(convention_date) FROM @newDays);
DECLARE @oldLast  DATE = (SELECT MAX(convention_date) FROM dbo.convention_days WHERE year = @fromYear);

UPDATE nd
SET    source_day_id = (
           SELECT MIN(cd.id)
           FROM   dbo.convention_days cd
           WHERE  cd.year = @fromYear
             AND  DATEDIFF(DAY, cd.convention_date, @oldLast)
                = DATEDIFF(DAY, nd.convention_date, @newLast)
       ),
       existed = IIF(EXISTS (
           SELECT 1 FROM dbo.convention_days x
           WHERE  x.year = @toYear AND x.convention_date = nd.convention_date
       ), 1, 0)
FROM   @newDays nd;

-- ── 1. Snapshot volunteers ─────────────────────────────────────────
-- Recruitment response = latest reply to a fromYear campaign flagged
-- is_recruitment. Years with no flagged campaign (e.g. 2026, before the
-- flag existed) fall back to any campaign that asked for a response.
DECLARE @hasRecruitment BIT = IIF(EXISTS (
    SELECT 1 FROM dbo.invitation_batches
    WHERE  year = @fromYear AND is_recruitment = 1
), 1, 0);

-- One snapshot row per department membership (convention years are shared
-- by every department, so the rollover covers all of them). A department's
-- recruitment reply comes from that department's own campaigns.
INSERT INTO dbo.volunteer_year_status
    (volunteer_id, year, department_id, was_active, was_disapproved, recruitment_response, response_other,
     response_batch_id, responded_at, decently_exported_at, decently_imported_at)
SELECT m.volunteer_id, @fromYear, m.department_id,
       m.active_current_year,
       IIF(m.disapproved_year = @fromYear, 1, 0),
       r.response, r.response_other, r.batch_id, r.responded_at,
       IIF(m.decently_exported = 1, m.decently_exported_time, NULL),
       IIF(m.decently_import = 1,   m.decently_imported_time, NULL)
FROM   dbo.department_members m
OUTER APPLY (
    SELECT TOP (1) i.response, i.response_other, i.batch_id, i.responded_at
    FROM   dbo.invitations i
    JOIN   dbo.invitation_batches b ON b.id = i.batch_id
    WHERE  i.volunteer_id = m.volunteer_id
      AND  b.department_id = m.department_id
      AND  b.year = @fromYear
      AND  b.response_needed = 1
      AND  (@hasRecruitment = 0 OR b.is_recruitment = 1)
      AND  ISNULL(i.revoked, 0) = 0
      AND  i.responded_at IS NOT NULL
    ORDER  BY i.responded_at DESC, i.id DESC
) r
WHERE NOT EXISTS (
    SELECT 1 FROM dbo.volunteer_year_status s
    WHERE  s.volunteer_id = m.volunteer_id
      AND  s.year = @fromYear
      AND  s.department_id = m.department_id
);
DECLARE @volunteersSnapshotted INT = @@ROWCOUNT;

-- ── 1b. Snapshot crews (3.18.0) ────────────────────────────────────
-- volunteer_crews carries over unchanged, so keep fromYear's crews.
INSERT INTO dbo.volunteer_year_crews (volunteer_id, year, category_id, department_id)
SELECT vc.volunteer_id, @fromYear, vc.category_id, vc.department_id
FROM   dbo.volunteer_crews vc
WHERE  NOT EXISTS (
    SELECT 1 FROM dbo.volunteer_year_crews x
    WHERE  x.volunteer_id = vc.volunteer_id
      AND  x.year = @fromYear
      AND  x.category_id = vc.category_id
);
DECLARE @crewsSnapshotted INT = @@ROWCOUNT;

-- ── 2. Reset every membership for the new year ─────────────────────
DECLARE @resetVolunteers TABLE (volunteer_id INT);

UPDATE dbo.department_members
SET    active_current_year = 0,
       decently_exported   = 0,
       decently_import     = 0
OUTPUT inserted.volunteer_id INTO @resetVolunteers
WHERE  active_current_year <> 0
   OR  decently_exported   <> 0
   OR  decently_import     <> 0;

UPDATE dbo.volunteer_in
SET    last_updated = SYSUTCDATETIME(),
       edited_by    = @editedBy
WHERE  id IN (SELECT volunteer_id FROM @resetVolunteers);
DECLARE @volunteersReset INT = @@ROWCOUNT;

-- ── 3. Close fromYear, open toYear ─────────────────────────────────
UPDATE dbo.convention_years
SET    status = 'closed', closed_by = @startedBy, closed_at = SYSUTCDATETIME()
WHERE  year = @fromYear;

-- The new year starts with the closing year's venue and time zone.
INSERT INTO dbo.convention_years
    (year, status, first_date, last_date, started_by,
     venue_city, venue_state, venue_zip, time_zone, time_zone_source,
     time_zone_set_by, time_zone_set_at)
SELECT @toYear, 'active', @newFirst, @newLast, @startedBy,
       p.venue_city, p.venue_state, p.venue_zip,
       COALESCE(p.time_zone, 'America/New_York'), p.time_zone_source,
       p.time_zone_set_by, p.time_zone_set_at
FROM   (SELECT 1 AS one) AS d
LEFT JOIN dbo.convention_years p ON p.year = @fromYear;

-- ── 4. Convention days ─────────────────────────────────────────────
INSERT INTO dbo.convention_days
    (year, label, convention_date, program_start, program_end, notes, schedulable)
SELECT @toYear,
       COALESCE(src.label, DATENAME(WEEKDAY, nd.convention_date)),
       nd.convention_date, NULL, NULL, NULL,
       COALESCE(src.schedulable, 1)
FROM   @newDays nd
LEFT JOIN dbo.convention_days src ON src.id = nd.source_day_id
WHERE  nd.existed = 0;
DECLARE @daysCreated INT = @@ROWCOUNT;

UPDATE nd
SET    new_day_id = (
           SELECT MIN(cd.id) FROM dbo.convention_days cd
           WHERE  cd.year = @toYear AND cd.convention_date = nd.convention_date
       )
FROM   @newDays nd
WHERE  nd.existed = 0;

-- ── 5. Locations & Tasks ───────────────────────────────────────────
DECLARE @locMap TABLE (old_id INT PRIMARY KEY, new_id INT NOT NULL);
DECLARE @subMap TABLE (old_id INT PRIMARY KEY, new_id INT NOT NULL);
DECLARE @locationsSkipped BIT = IIF(EXISTS (
    SELECT 1 FROM dbo.locations_tasks WHERE year = @toYear
), 1, 0);
DECLARE @capacityRulesCopied INT = 0;

IF @carryLocations = 1 AND @locationsSkipped = 0
BEGIN
    MERGE dbo.locations_tasks AS t
    USING (SELECT * FROM dbo.locations_tasks WHERE year = @fromYear) AS s
    ON 1 = 0
    WHEN NOT MATCHED THEN
        INSERT (year, name, type, description, capacity, address, lat, lng,
                maps_url, active, created_by, department_id, classification_id)
        VALUES (@toYear, s.name, s.type, s.description, s.capacity, s.address,
                s.lat, s.lng, s.maps_url, s.active, s.created_by,
                s.department_id, s.classification_id)
    OUTPUT s.id, inserted.id INTO @locMap (old_id, new_id);

    MERGE dbo.location_sub_locations AS t
    USING (
        SELECT sl.*, m.new_id AS new_location_id
        FROM   dbo.location_sub_locations sl
        JOIN   @locMap m ON m.old_id = sl.location_task_id
    ) AS s
    ON 1 = 0
    WHEN NOT MATCHED THEN
        INSERT (location_task_id, name, sub_type_id, display_order, active, department_id)
        VALUES (s.new_location_id, s.name, s.sub_type_id, s.display_order, s.active, s.department_id)
    OUTPUT s.id, inserted.id INTO @subMap (old_id, new_id);

    -- Rules are copied with MERGE so each copy's old id can be mapped, and
    -- the positions each rule notifies (phase 3d-5) come along with it.
    DECLARE @ruleMap TABLE (old_id INT PRIMARY KEY, new_id INT NOT NULL);

    MERGE dbo.capacity_alert_rules AS t
    USING (
        SELECT r.*, lm.new_id AS new_location_id, sm.new_id AS new_sub_location_id
        FROM   dbo.capacity_alert_rules r
        JOIN   @locMap lm      ON lm.old_id = r.location_task_id
        LEFT JOIN @subMap sm   ON sm.old_id = r.sub_location_id
        WHERE  r.sub_location_id IS NULL OR sm.new_id IS NOT NULL
    ) AS s
    ON 1 = 0
    WHEN NOT MATCHED THEN
        INSERT (location_task_id, sub_location_id, threshold_type, threshold_value,
                direction, message_override, is_armed, active, created_by,
                department_id)
        VALUES (s.new_location_id, s.new_sub_location_id, s.threshold_type, s.threshold_value,
                s.direction, s.message_override, 1, s.active, s.created_by,
                s.department_id)
    OUTPUT s.id, inserted.id INTO @ruleMap (old_id, new_id);
    SET @capacityRulesCopied = @@ROWCOUNT;

    INSERT INTO dbo.capacity_alert_positions (rule_id, position_id, department_id)
    SELECT rm.new_id, cap.position_id, cap.department_id
    FROM   dbo.capacity_alert_positions cap
    JOIN   @ruleMap rm ON rm.old_id = cap.rule_id;
END
ELSE
BEGIN
    -- Locations not copied now: match any existing toYear locations by
    -- name and type so the structure copy can still re-point assignments.
    INSERT INTO @locMap (old_id, new_id)
    SELECT o.id, MIN(n.id)
    FROM   dbo.locations_tasks o
    JOIN   dbo.locations_tasks n
           ON n.year = @toYear AND n.name = o.name AND n.type = o.type
    WHERE  o.year = @fromYear
    GROUP  BY o.id;
END

-- ── 6. Session / shift structure ───────────────────────────────────
DECLARE @sessMap  TABLE (old_id INT PRIMARY KEY, new_id INT NOT NULL);
DECLARE @shiftMap TABLE (old_id INT PRIMARY KEY, new_id INT NOT NULL);
DECLARE @asgMap   TABLE (old_id INT PRIMARY KEY, new_id INT NOT NULL);
DECLARE @assignmentsSkipped   INT = 0;
DECLARE @rendezvousCopied     INT = 0;
DECLARE @alertSchedulesCopied INT = 0;

IF @carryStructure = 1
BEGIN
    MERGE dbo.sessions AS t
    USING (
        SELECT se.*, nd.new_day_id
        FROM   dbo.sessions se
        JOIN   @newDays nd ON nd.source_day_id = se.convention_day_id
        WHERE  nd.existed = 0
    ) AS s
    ON 1 = 0
    WHEN NOT MATCHED THEN
        INSERT (convention_day_id, label, session_order, start_time, end_time,
                notes)
        VALUES (s.new_day_id, s.label, s.session_order, s.start_time, s.end_time,
                s.notes)
    OUTPUT s.id, inserted.id INTO @sessMap (old_id, new_id);

    MERGE dbo.shifts AS t
    USING (
        SELECT sh.*, m.new_id AS new_session_id
        FROM   dbo.shifts sh
        JOIN   @sessMap m ON m.old_id = sh.session_id
    ) AS s
    ON 1 = 0
    WHEN NOT MATCHED THEN
        INSERT (session_id, label, start_time, end_time, notes,
                invitable, sms_code, department_id, is_meeting, category_id)
        VALUES (s.new_session_id, s.label, s.start_time, s.end_time,
                s.notes, s.invitable, s.sms_code,
                s.department_id, s.is_meeting, s.category_id)
    OUTPUT s.id, inserted.id INTO @shiftMap (old_id, new_id);

    -- Crews each shift may overlap with (3.1.0).
    INSERT INTO dbo.shift_double_booking (shift_id, category_id, department_id)
    SELECT sm.new_id, db.category_id, db.department_id
    FROM   dbo.shift_double_booking db
    JOIN   @shiftMap sm ON sm.old_id = db.shift_id;

    MERGE dbo.schedule_assignments AS t
    USING (
        SELECT sa.*, sm.new_id AS new_shift_id, lm.new_id AS new_location_id
        FROM   dbo.schedule_assignments sa
        JOIN   @shiftMap sm ON sm.old_id = sa.shift_id
        JOIN   @locMap   lm ON lm.old_id = sa.location_task_id
    ) AS s
    ON 1 = 0
    WHEN NOT MATCHED THEN
        INSERT (shift_id, location_task_id, notes, department_id)
        VALUES (s.new_shift_id, s.new_location_id, s.notes, s.department_id)
    OUTPUT s.id, inserted.id INTO @asgMap (old_id, new_id);

    SET @assignmentsSkipped = (
        SELECT COUNT(*)
        FROM   dbo.schedule_assignments sa
        JOIN   @shiftMap sm ON sm.old_id = sa.shift_id
        WHERE  NOT EXISTS (SELECT 1 FROM @asgMap a WHERE a.old_id = sa.id)
    );

    INSERT INTO dbo.shift_rendezvous_points
        (schedule_assignment_id, description, address, latitude, longitude,
         floor_number, photo_blob_name, created_by, updated_by, department_id)
    SELECT am.new_id, rp.description, rp.address, rp.latitude, rp.longitude,
           rp.floor_number, rp.photo_blob_name, rp.created_by, @startedBy,
           rp.department_id
    FROM   dbo.shift_rendezvous_points rp
    JOIN   @asgMap am ON am.old_id = rp.schedule_assignment_id;
    SET @rendezvousCopied = @@ROWCOUNT;

    -- Seats by role (3.4.0): each location keeps its roles and numbers —
    -- only of roles still in use (2026-12-04: retired or deleted roles
    -- don't carry into the new year).
    INSERT INTO dbo.shift_role_slots
        (schedule_assignment_id, role_id, department_id, min_count, target_count, max_count)
    SELECT am.new_id, rs.role_id, rs.department_id, rs.min_count, rs.target_count, rs.max_count
    FROM   dbo.shift_role_slots rs
    JOIN   @asgMap am ON am.old_id = rs.schedule_assignment_id
    JOIN   dbo.crew_roles cr ON cr.id = rs.role_id AND cr.active = 1 AND cr.deleted_at IS NULL;

    IF @oldLast IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM dbo.shift_alert_schedules WHERE year = @toYear)
    BEGIN
        INSERT INTO dbo.shift_alert_schedules
            (year, name, fire_date, fire_time_local, fire_time_utc, alert_category,
             departments, include_null_dept, message_override, active, created_by,
             department_id)
        SELECT @toYear, name,
               DATEADD(DAY, DATEDIFF(DAY, @oldLast, @newLast), fire_date),
               fire_time_local, fire_time_utc, alert_category, departments,
               include_null_dept, message_override, active, created_by, department_id
        FROM   dbo.shift_alert_schedules
        WHERE  year = @fromYear;
        SET @alertSchedulesCopied = @@ROWCOUNT;
    END
END

-- ── 7. Signs back to planned ───────────────────────────────────────
DECLARE @signsReset INT = 0;
IF @resetSigns = 1
BEGIN
    UPDATE dbo.sign_attachments
    SET    status = 'planned', installed_by = NULL, installed_at = NULL, removed_at = NULL
    WHERE  status <> 'planned';
    SET @signsReset = @@ROWCOUNT;
END

-- ── 8. Access reset (multi-department phase 3d-7f) ────────────────
-- Snapshot who held what, then everyone goes back to their department's
-- default position except the positions and grants picked to carry over
-- (@keepPositionsJson / @keepGrantsJson, checked by the route), shared
-- counting accounts are archived, and the oversight structure keeps its
-- boxes but loses its names. Every removal is logged as 'year-reset'.
DECLARE @keepPos TABLE (volunteer_id INT, position_id INT, PRIMARY KEY (volunteer_id, position_id));
INSERT INTO @keepPos (volunteer_id, position_id)
SELECT DISTINCT volunteerId, positionId
FROM   OPENJSON(@keepPositionsJson) WITH (volunteerId INT '$.volunteerId', positionId INT '$.positionId')
WHERE  volunteerId IS NOT NULL AND positionId IS NOT NULL;

DECLARE @keepGrant TABLE (volunteer_id INT, department_id INT, permission_key NVARCHAR(64),
                          PRIMARY KEY (volunteer_id, department_id, permission_key));
INSERT INTO @keepGrant (volunteer_id, department_id, permission_key)
SELECT DISTINCT volunteerId, departmentId, [key]
FROM   OPENJSON(@keepGrantsJson) WITH (volunteerId INT '$.volunteerId', departmentId INT '$.departmentId',
                                       [key] NVARCHAR(64) '$.key')
WHERE  volunteerId IS NOT NULL AND departmentId IS NOT NULL AND [key] IS NOT NULL;

-- History first
INSERT INTO dbo.member_position_history (year, volunteer_id, department_id, position_id, position_name, tier)
SELECT @fromYear, mp.volunteer_id, mp.department_id, mp.position_id, p.name, p.tier
FROM   dbo.member_positions mp
JOIN   dbo.positions p ON p.id = mp.position_id
WHERE  NOT EXISTS (SELECT 1 FROM dbo.member_position_history h
                   WHERE h.year = @fromYear AND h.volunteer_id = mp.volunteer_id AND h.position_id = mp.position_id);
DECLARE @positionsSnapshotted INT = @@ROWCOUNT;

INSERT INTO dbo.member_permission_history (year, volunteer_id, department_id, permission_key, note)
SELECT @fromYear, g.volunteer_id, g.department_id, g.permission_key, g.note
FROM   dbo.member_permissions g
WHERE  (g.expires_at IS NULL OR g.expires_at > SYSUTCDATETIME())
  AND  NOT EXISTS (SELECT 1 FROM dbo.member_permission_history h
                   WHERE h.year = @fromYear AND h.volunteer_id = g.volunteer_id
                     AND h.department_id = g.department_id AND h.permission_key = g.permission_key);

INSERT INTO dbo.oversight_structure_history (year, node_id, department_id, role_title, volunteer_id)
SELECT @fromYear, os.id, os.department_id, os.role_title, os.volunteer_id
FROM   dbo.oversight_structure os
WHERE  NOT EXISTS (SELECT 1 FROM dbo.oversight_structure_history h WHERE h.year = @fromYear AND h.node_id = os.id);

-- Shared counting accounts: can log counts, have no schedule of their own,
-- are not convention admins. Archived (they can't sign in) and stripped.
DECLARE @counters TABLE (volunteer_id INT PRIMARY KEY);
INSERT INTO @counters (volunteer_id)
SELECT v.id
FROM   dbo.volunteer_in v
WHERE  ISNULL(v.is_convention_admin, 0) = 0
  AND  v.registration_status <> 'archived'
  AND  EXISTS (SELECT 1 FROM dbo.member_positions mp
               JOIN dbo.positions p ON p.id = mp.position_id AND p.active = 1
               JOIN dbo.position_permissions pp ON pp.position_id = p.id
               WHERE mp.volunteer_id = v.id AND pp.permission_key = N'counts.log')
  AND  NOT EXISTS (SELECT 1 FROM dbo.member_positions mp
                   JOIN dbo.positions p ON p.id = mp.position_id AND p.active = 1
                   JOIN dbo.position_permissions pp ON pp.position_id = p.id
                   WHERE mp.volunteer_id = v.id AND pp.permission_key = N'self.viewSchedule');

UPDATE v
SET    registration_status = 'archived',
       last_updated        = SYSUTCDATETIME(),
       edited_by           = @editedBy
FROM   dbo.volunteer_in v
JOIN   @counters c ON c.volunteer_id = v.id;
DECLARE @countingArchived INT = @@ROWCOUNT;

-- Positions: everything but the default position and the kept ones goes.
DECLARE @removedPos TABLE (volunteer_id INT, department_id INT, position_id INT);
DELETE mp
OUTPUT deleted.volunteer_id, deleted.department_id, deleted.position_id INTO @removedPos
FROM   dbo.member_positions mp
JOIN   dbo.positions p ON p.id = mp.position_id
WHERE  (p.is_default = 0 OR mp.volunteer_id IN (SELECT volunteer_id FROM @counters))
  AND  NOT EXISTS (SELECT 1 FROM @keepPos k
                   WHERE k.volunteer_id = mp.volunteer_id AND k.position_id = mp.position_id
                     AND mp.volunteer_id NOT IN (SELECT volunteer_id FROM @counters));

INSERT INTO dbo.permission_grant_log (department_id, volunteer_id, action, position_id, actor_id, actor_name)
SELECT department_id, volunteer_id, N'year-reset', position_id, @startedBy, @editedBy
FROM   @removedPos;

-- Anyone left with no position gets the default one (finished
-- registering: registration_status 'completed', so not archived or deleted).
INSERT INTO dbo.member_positions (volunteer_id, department_id, position_id, granted_by)
SELECT m.volunteer_id, m.department_id, p.id, N'year reset'
FROM   dbo.department_members m
JOIN   dbo.volunteer_in v ON v.id = m.volunteer_id AND v.registration_status = 'completed'
JOIN   dbo.positions p ON p.department_id = m.department_id AND p.is_default = 1 AND p.active = 1
WHERE  NOT EXISTS (SELECT 1 FROM dbo.member_positions mp
                   JOIN dbo.positions hp ON hp.id = mp.position_id AND hp.active = 1
                   WHERE mp.volunteer_id = m.volunteer_id AND mp.department_id = m.department_id);

-- Grants: only the kept ones stay.
DECLARE @removedGrants TABLE (volunteer_id INT, department_id INT, permission_key NVARCHAR(64));
DELETE g
OUTPUT deleted.volunteer_id, deleted.department_id, deleted.permission_key INTO @removedGrants
FROM   dbo.member_permissions g
WHERE  NOT EXISTS (SELECT 1 FROM @keepGrant k
                   WHERE k.volunteer_id = g.volunteer_id AND k.department_id = g.department_id
                     AND k.permission_key = g.permission_key)
   OR  g.volunteer_id IN (SELECT volunteer_id FROM @counters);

INSERT INTO dbo.permission_grant_log (department_id, volunteer_id, action, permission_key, actor_id, actor_name)
SELECT department_id, volunteer_id, N'year-reset', permission_key, @startedBy, @editedBy
FROM   @removedGrants;

-- Oversight structure: keep the boxes, clear the names.
UPDATE dbo.oversight_structure SET volunteer_id = NULL WHERE volunteer_id IS NOT NULL;
DECLARE @oversightCleared INT = @@ROWCOUNT;

-- ── 9. Congregations: a new list every year (3.27.0) ──────────────
DECLARE @congregationsCleared INT = (SELECT COUNT(*) FROM dbo.congregations WHERE attending = 1);
IF @congregationsCleared > 0
    UPDATE dbo.congregations
    SET    last_attending = attending, attending = 0,
           updated_at = SYSUTCDATETIME(), updated_by = @editedBy
    WHERE  attending = 1 OR last_attending = 1;
MERGE dbo.convention_settings AS t
USING (SELECT N'congregations.list_pending' AS setting_key) AS s ON t.setting_key = s.setting_key
WHEN MATCHED THEN UPDATE SET setting_value = N'1', updated_at = SYSUTCDATETIME(), updated_by = @startedBy
WHEN NOT MATCHED THEN INSERT (setting_key, setting_value, updated_by) VALUES (s.setting_key, N'1', @startedBy);

COMMIT TRANSACTION;

SELECT
    @positionsSnapshotted                                     AS positionsSnapshotted,
    (SELECT COUNT(DISTINCT volunteer_id) FROM @removedPos)    AS peopleReset,
    (SELECT COUNT(*) FROM @keepPos)                           AS positionsKept,
    (SELECT COUNT(*) FROM @removedGrants)                     AS grantsRemoved,
    (SELECT COUNT(*) FROM @keepGrant)                         AS grantsKept,
    @countingArchived                                         AS countingArchived,
    @oversightCleared                                         AS oversightCleared,
    @volunteersSnapshotted                                    AS volunteersSnapshotted,
    @crewsSnapshotted                                         AS crewsSnapshotted,
    @volunteersReset                                          AS volunteersReset,
    @daysCreated                                              AS daysCreated,
    (SELECT COUNT(*) FROM @newDays WHERE existed = 1)         AS daysAlreadyExisted,
    (SELECT COUNT(DISTINCT se.convention_day_id)
       FROM @sessMap m JOIN dbo.sessions se ON se.id = m.new_id) AS daysWithStructure,
    IIF(@carryLocations = 1 AND @locationsSkipped = 0,
        (SELECT COUNT(*) FROM @locMap), 0)                    AS locationsCopied,
    CAST(IIF(@carryLocations = 1, @locationsSkipped, 0) AS BIT) AS locationsSkipped,
    (SELECT COUNT(*) FROM @subMap)                            AS subLocationsCopied,
    @capacityRulesCopied                                      AS capacityRulesCopied,
    (SELECT COUNT(*) FROM @sessMap)                           AS sessionsCopied,
    (SELECT COUNT(*) FROM @shiftMap)                          AS shiftsCopied,
    (SELECT COUNT(*) FROM @asgMap)                            AS assignmentsCopied,
    @assignmentsSkipped                                       AS assignmentsSkipped,
    @rendezvousCopied                                         AS rendezvousCopied,
    @alertSchedulesCopied                                     AS alertSchedulesCopied,
    @signsReset                                               AS signsReset,
    @congregationsCleared                                     AS congregationsCleared;
        `,
        (req) => {
            req.input('fromYear',       sql.Int,              opts.fromYear);
            req.input('toYear',         sql.Int,              opts.toYear);
            req.input('datesJson',      sql.NVarChar(sql.MAX), JSON.stringify(opts.dates));
            req.input('carryLocations', sql.Bit,              opts.carryLocations ? 1 : 0);
            req.input('carryStructure', sql.Bit,              opts.carryStructure ? 1 : 0);
            req.input('resetSigns',     sql.Bit,              opts.resetSigns ? 1 : 0);
            req.input('startedBy',      sql.Int,              opts.startedBy);
            req.input('editedBy',       sql.NVarChar(100),    opts.editedBy || 'year rollover');
            req.input('keepPositionsJson', sql.NVarChar(sql.MAX), JSON.stringify(opts.keepPositions ?? []));
            req.input('keepGrantsJson',    sql.NVarChar(sql.MAX), JSON.stringify(opts.keepGrants ?? []));
        }
    );
    forgetConventionSetting('congregations.list_pending');
    return result.recordset?.[0] ?? null;
}

/**
 * Resolve year-scoped record ids to their convention years in one query
 * and return the EARLIEST year found (null when none resolve). Used by
 * middleware/closedYearGuard.js to refuse writes to closed years.
 *
 * Kinds: year (the id IS the year), day, session, shift, assignment,
 * location, subLocation, capacityRule, rendezvous, alertSchedule, slot,
 * blackout, batch, invitation, meeting, lesson.
 *
 * @param {Array<{ k: string, id: number }>} refs
 * @returns {Promise<number|null>}
 */
export async function getMinYearForRefs(refs) {
    if (!Array.isArray(refs) || refs.length === 0) return null;
    const result = await exec(
        `
        WITH r AS (
            SELECT k, id
            FROM   OPENJSON(@refs) WITH (k NVARCHAR(20) '$.k', id INT '$.id')
        )
        SELECT MIN(y) AS minYear
        FROM (
            SELECT r.id AS y
              FROM r WHERE r.k = 'year'
            UNION ALL
            SELECT cd.year FROM r
              JOIN dbo.convention_days cd ON cd.id = r.id
             WHERE r.k = 'day'
            UNION ALL
            SELECT cd.year FROM r
              JOIN dbo.sessions se        ON se.id = r.id
              JOIN dbo.convention_days cd ON cd.id = se.convention_day_id
             WHERE r.k = 'session'
            UNION ALL
            SELECT cd.year FROM r
              JOIN dbo.shifts sh          ON sh.id = r.id
              JOIN dbo.sessions se        ON se.id = sh.session_id
              JOIN dbo.convention_days cd ON cd.id = se.convention_day_id
             WHERE r.k = 'shift'
            UNION ALL
            SELECT cd.year FROM r
              JOIN dbo.schedule_assignments sa ON sa.id = r.id
              JOIN dbo.shifts sh               ON sh.id = sa.shift_id
              JOIN dbo.sessions se             ON se.id = sh.session_id
              JOIN dbo.convention_days cd      ON cd.id = se.convention_day_id
             WHERE r.k = 'assignment'
            UNION ALL
            SELECT lt.year FROM r
              JOIN dbo.locations_tasks lt ON lt.id = r.id
             WHERE r.k = 'location'
            UNION ALL
            SELECT lt.year FROM r
              JOIN dbo.location_sub_locations sl ON sl.id = r.id
              JOIN dbo.locations_tasks lt        ON lt.id = sl.location_task_id
             WHERE r.k = 'subLocation'
            UNION ALL
            SELECT lt.year FROM r
              JOIN dbo.capacity_alert_rules car ON car.id = r.id
              JOIN dbo.locations_tasks lt       ON lt.id = car.location_task_id
             WHERE r.k = 'capacityRule'
            UNION ALL
            SELECT cd.year FROM r
              JOIN dbo.shift_rendezvous_points rp ON rp.id = r.id
              JOIN dbo.schedule_assignments sa    ON sa.id = rp.schedule_assignment_id
              JOIN dbo.shifts sh                  ON sh.id = sa.shift_id
              JOIN dbo.sessions se                ON se.id = sh.session_id
              JOIN dbo.convention_days cd         ON cd.id = se.convention_day_id
             WHERE r.k = 'rendezvous'
            UNION ALL
            SELECT sas.year FROM r
              JOIN dbo.shift_alert_schedules sas ON sas.id = r.id
             WHERE r.k = 'alertSchedule'
            UNION ALL
            SELECT cd.year FROM r
              JOIN dbo.shift_slot_assignments ssa ON ssa.id = r.id
              JOIN dbo.convention_days cd         ON cd.id = ssa.convention_day_id
             WHERE r.k = 'slot'
            UNION ALL
            SELECT cd.year FROM r
              JOIN dbo.volunteer_blackouts vb ON vb.id = r.id
              JOIN dbo.convention_days cd     ON cd.id = vb.convention_day_id
             WHERE r.k = 'blackout'
            UNION ALL
            SELECT ib.year FROM r
              JOIN dbo.invitation_batches ib ON ib.id = r.id
             WHERE r.k = 'batch'
            UNION ALL
            SELECT COALESCE(ib.year, cd.year) FROM r
              JOIN dbo.invitations i ON i.id = r.id
              LEFT JOIN dbo.invitation_batches ib ON ib.id = i.batch_id
              LEFT JOIN dbo.convention_days cd    ON cd.id = i.convention_day_id
             WHERE r.k = 'invitation'
            UNION ALL
            SELECT cm.year FROM r
              JOIN dbo.campaign_meetings cm ON cm.id = r.id
             WHERE r.k = 'meeting'
            UNION ALL
            SELECT ll.year FROM r
              JOIN dbo.lessons_learned ll ON ll.id = r.id
             WHERE r.k = 'lesson'
            UNION ALL
            SELECT ot.year FROM r
              JOIN dbo.oversight_todos ot ON ot.id = r.id
             WHERE r.k = 'todo'
        ) t;
        `,
        (req) => { req.input('refs', sql.NVarChar(sql.MAX), JSON.stringify(refs)); }
    );
    return result.recordset?.[0]?.minYear ?? null;
}

// ============================================================
// ROLE STANDARDS (3.16.0, TODO #9): who may serve in a role, as "ways in"
// (public/js/roleStandardsCore.js), and each person's standing for a year
// (Volunteer Services only). The department's standards apply to every
// role whose "Use department standards" switch is on.
// ============================================================

/**
 * The volunteer_in columns the standards check reads, as std_* aliases.
 *
 * @param {string} alias  The volunteer_in alias in the query.
 * @returns {string}
 */
function standardsProfileSql(alias) {
    return `${alias}.dobirth AS std_dobirth, ${alias}.gender AS std_gender, ${alias}.stamina AS std_stamina,
                CAST(${alias}.elder AS BIT) AS std_elder, CAST(${alias}.minServ AS BIT) AS std_minServ,
                CAST(${alias}.regPioneer AS BIT) AS std_regPioneer, CAST(${alias}.auxPioneer AS BIT) AS std_auxPioneer,
                CAST(${alias}.specPioneer AS BIT) AS std_specPioneer, CAST(${alias}.sfs AS BIT) AS std_sfs`;
}

/** The assignment columns, by their std_ alias suffix. */
const STANDARDS_ASSIGNMENT_KEYS = Object.freeze(['elder', 'minServ', 'regPioneer', 'auxPioneer', 'specPioneer', 'sfs']);

/**
 * A row's std_* columns as a profile.
 *
 * @param {object} r
 * @returns {{ dobirth: Date|null, gender: 'male'|'female'|null, stamina: number|null, assignments: string[] }}
 */
function standardsProfileOf(r) {
    const gender = String(r.std_gender || '').toLowerCase();
    const stamina = Number(r.std_stamina);
    return {
        dobirth: r.std_dobirth ? new Date(r.std_dobirth) : null,
        gender: gender === 'male' || gender === 'female' ? gender : null,
        stamina: Number.isInteger(stamina) && stamina >= 1 && stamina <= 5 ? stamina : null,
        assignments: STANDARDS_ASSIGNMENT_KEYS.filter((k) => r[`std_${k}`] === true || r[`std_${k}`] === 1),
    };
}

/**
 * Parse stored standards JSON; bad text = none. (The core module's
 * parseWays() also checks them; this keeps dbSync free of it.)
 *
 * @param {string|null|undefined} text
 * @returns {any[]}
 */
function _standardsList(text) {
    if (!text) return [];
    try {
        const v = JSON.parse(text);
        return Array.isArray(v) ? v : [];
    } catch {
        return [];
    }
}

/**
 * The current department's standards (its ways in, unchecked JSON list).
 *
 * @returns {Promise<any[]>}
 */
export async function getDepartmentStandards() {
    const result = await exec(
        `SELECT standards_json FROM dbo.departments
         WHERE id = CAST(SESSION_CONTEXT(N'department_id') AS INT);`,
    );
    return _standardsList(result.recordset?.[0]?.standards_json);
}

/**
 * Save the current department's standards (already checked by the caller).
 *
 * @param {any[]} ways  An empty list clears them (anyone).
 * @returns {Promise<void>}
 */
export async function saveDepartmentStandards(ways) {
    await exec(
        `UPDATE dbo.departments SET standards_json = @json
         WHERE id = CAST(SESSION_CONTEXT(N'department_id') AS INT);`,
        (req) => { req.input('json', sql.NVarChar(sql.MAX), ways.length ? JSON.stringify(ways) : null); },
    );
}

/**
 * @typedef {object} RoleStandardsRow
 * @property {number} id
 * @property {number|null} categoryId   The crew; null = department-wide.
 * @property {string|null} crewName
 * @property {string|null} crewColor
 * @property {string} name
 * @property {string} shortLabel
 * @property {'lead'|'assistant'|'member'} tier
 * @property {boolean} active
 * @property {boolean} useDepartmentStandards
 * @property {any[]} ways              The role's own ways in.
 */

/**
 * The current department's crew roles with their standards. In the same
 * order as getCrewRoles(): department-wide first, then by crew.
 *
 * @returns {Promise<RoleStandardsRow[]>}
 */
export async function getRoleStandards() {
    const result = await exec(
        `SELECT r.id, r.category_id, sc.name AS crew_name, sc.color AS crew_color,
                r.name, r.short_label, r.tier, r.active,
                r.use_department_standards, r.standards_json
         FROM dbo.crew_roles r
         LEFT JOIN dbo.scheduler_categories sc ON sc.id = r.category_id
         WHERE r.deleted_at IS NULL
         ORDER BY CASE WHEN r.category_id IS NULL THEN 0 ELSE 1 END, sc.name, r.category_id,
                  ${roleTierRankSql('r')}, r.sort_order, r.name;`,
    );
    return (result.recordset || []).map(_roleStandardsRow);
}

/**
 * Map a crew_roles row for the standards.
 *
 * @param {object} r
 * @returns {RoleStandardsRow}
 */
function _roleStandardsRow(r) {
    return {
        id: r.id,
        categoryId: r.category_id ?? null,
        crewName: r.crew_name ?? null,
        crewColor: r.crew_color ?? null,
        name: r.name || '',
        shortLabel: r.short_label || '',
        tier: r.tier,
        active: r.active === true || r.active === 1,
        useDepartmentStandards: r.use_department_standards !== false && r.use_department_standards !== 0,
        ways: _standardsList(r.standards_json),
    };
}

/**
 * Save a role's standards switch and its own ways in (already checked).
 * Row-level security keeps it to the current department.
 *
 * @param {number} roleId
 * @param {boolean} useDepartmentStandards
 * @param {any[]} ways
 * @returns {Promise<boolean>}  false when the role isn't the department's.
 */
export async function saveRoleStandards(roleId, useDepartmentStandards, ways) {
    const result = await exec(
        `UPDATE dbo.crew_roles
         SET use_department_standards = @use, standards_json = @json
         WHERE id = @id;
         SELECT @@ROWCOUNT AS n;`,
        (req) => {
            req.input('id', sql.Int, roleId);
            req.input('use', sql.Bit, useDepartmentStandards ? 1 : 0);
            req.input('json', sql.NVarChar(sql.MAX), ways.length ? JSON.stringify(ways) : null);
        },
    );
    return Number(result.recordset?.[0]?.n) > 0;
}

/**
 * Every active department's standards and roles (Volunteer Services view),
 * by department id. Run in system scope.
 *
 * @returns {Promise<Map<number, { ways: any[], roles: RoleStandardsRow[] }>>}
 */
export async function getAllDepartmentStandards() {
    const result = await withScope('system', () => exec(
        `SELECT d.id, d.standards_json FROM dbo.departments d WHERE d.active = 1;
         SELECT r.id, r.department_id, r.category_id, sc.name AS crew_name, sc.color AS crew_color,
                r.name, r.short_label, r.tier, r.active, r.use_department_standards, r.standards_json
         FROM dbo.crew_roles r
         LEFT JOIN dbo.scheduler_categories sc ON sc.id = r.category_id
         WHERE r.deleted_at IS NULL;`,
    ));
    const [depts = [], roles = []] = result.recordsets || [];
    /** @type {Map<number, { ways: any[], roles: RoleStandardsRow[] }>} */
    const map = new Map();
    for (const d of depts) map.set(d.id, { ways: _standardsList(d.standards_json), roles: [] });
    for (const r of roles) map.get(r.department_id)?.roles.push(_roleStandardsRow(r));
    return map;
}

/**
 * The first convention day of a year (ages are counted on it); null when
 * the year has no days yet.
 *
 * @param {number} year
 * @returns {Promise<Date|null>}
 */
export async function getFirstConventionDate(year) {
    const result = await exec(
        `SELECT MIN(convention_date) AS first_day FROM dbo.convention_days WHERE year = @year;`,
        (req) => { req.input('year', sql.Int, year); },
    );
    const d = result.recordset?.[0]?.first_day;
    return d ? new Date(d) : null;
}

/**
 * People's standing for a year (Volunteer Services only). Run in system
 * scope; the table has no department.
 *
 * @param {number} year
 * @param {number[]} volunteerIds
 * @returns {Promise<Map<number, { standing: 'good'|'exemplary', source: string, setBy: string|null, setAt: Date }>>}
 */
export async function getStandingForYear(year, volunteerIds) {
    /** @type {Map<number, any>} */
    const map = new Map();
    const ids = [...new Set(volunteerIds.filter((n) => Number.isInteger(n) && n > 0))];
    if (!ids.length) return map;
    const result = await withScope('system', () => exec(
        `SELECT s.volunteer_id, s.standing, s.source, s.set_by, s.set_at
         FROM dbo.volunteer_standing s
         WHERE s.year = @year
           AND s.volunteer_id IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids));`,
        (req) => {
            req.input('year', sql.Int, year);
            req.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids));
        },
    ));
    for (const r of result.recordset || []) {
        map.set(r.volunteer_id, { standing: r.standing, source: r.source, setBy: r.set_by ?? null, setAt: r.set_at });
    }
    return map;
}

/**
 * Set or clear a person's standing for a year (Volunteer Services, or the
 * Decently import). Run in system scope.
 *
 * @param {{ volunteerId: number, year: number, standing: 'good'|'exemplary'|null,
 *           source: 'decently'|'manual', by: string|null }} data
 * @returns {Promise<void>}
 */
export async function setVolunteerStanding(data) {
    await withScope('system', () => exec(
        data.standing
            ? `MERGE dbo.volunteer_standing AS t
               USING (SELECT @vol AS volunteer_id, @year AS year) AS s
                  ON t.volunteer_id = s.volunteer_id AND t.year = s.year
               WHEN MATCHED THEN UPDATE SET standing = @standing, source = @source, set_by = @by, set_at = SYSUTCDATETIME()
               WHEN NOT MATCHED THEN INSERT (volunteer_id, year, standing, source, set_by)
                    VALUES (@vol, @year, @standing, @source, @by);`
            : `DELETE FROM dbo.volunteer_standing WHERE volunteer_id = @vol AND year = @year;`,
        (req) => {
            req.input('vol', sql.Int, data.volunteerId);
            req.input('year', sql.Int, data.year);
            req.input('standing', sql.NVarChar(10), data.standing || null);
            req.input('source', sql.NVarChar(10), data.source);
            req.input('by', sql.NVarChar(200), data.by || null);
        },
    ));
}

/**
 * Clear people's standing for a year (a Decently import shows them not
 * approved). Run in system scope.
 *
 * @param {number} year
 * @param {number[]} volunteerIds
 * @returns {Promise<number>}  Rows removed.
 */
export async function clearVolunteerStanding(year, volunteerIds) {
    const ids = [...new Set(volunteerIds.filter((n) => Number.isInteger(n) && n > 0))];
    if (!ids.length) return 0;
    const result = await withScope('system', () => exec(
        `DELETE FROM dbo.volunteer_standing
         WHERE year = @year AND volunteer_id IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids));
         SELECT @@ROWCOUNT AS n;`,
        (req) => {
            req.input('year', sql.Int, year);
            req.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids));
        },
    ));
    return Number(result.recordset?.[0]?.n) || 0;
}

/**
 * What the Scheduler's seat check needs (3.16.0): the role (its switch and
 * own standards), the department's standards, and the person's profile.
 * Row-level security keeps the role to the current department.
 *
 * @param {number} roleId
 * @param {number} volunteerId
 * @returns {Promise<{ role: RoleStandardsRow, departmentWays: any[],
 *   profile: ReturnType<typeof standardsProfileOf> }|null>}  null when the role or person isn't found.
 */
export async function getSeatStandardsCheck(roleId, volunteerId) {
    const result = await exec(
        `SELECT r.id, r.category_id, CAST(NULL AS NVARCHAR(100)) AS crew_name, CAST(NULL AS VARCHAR(7)) AS crew_color,
                r.name, r.short_label, r.tier, r.active, r.use_department_standards, r.standards_json,
                d.standards_json AS department_standards
         FROM dbo.crew_roles r
         JOIN dbo.departments d ON d.id = r.department_id
         WHERE r.id = @roleId;
         SELECT ${standardsProfileSql('v')}
         FROM dbo.volunteer_in v WHERE v.id = @volId;`,
        (req) => {
            req.input('roleId', sql.Int, roleId);
            req.input('volId', sql.Int, volunteerId);
        },
    );
    const [roles = [], people = []] = result.recordsets || [];
    if (!roles[0] || !people[0]) return null;
    return {
        role: _roleStandardsRow(roles[0]),
        departmentWays: _standardsList(roles[0].department_standards),
        profile: standardsProfileOf(people[0]),
    };
}

/**
 * Every seat filled this year with the person's profile (Schedule Analysis:
 * people in roles whose standards they don't meet). Row-level security
 * keeps it to the current department.
 *
 * @param {number} year
 * @returns {Promise<Array<{ volunteer_id: number, volunteer_name: string, role_id: number,
 *   role_name: string, shift_id: number, shift_label: string, day_id: number, day_label: string,
 *   location_name: string|null, schedule_assignment_id: number,
 *   profile: ReturnType<typeof standardsProfileOf> }>>}
 */
export async function getStandardsPlacementsForYear(year) {
    const result = await exec(
        `SELECT
            ssa.volunteer_id,
            v.firstName + N' ' + v.lastName AS volunteer_name,
            ssa.role_id,
            r.name                 AS role_name,
            sa.shift_id,
            sh.label               AS shift_label,
            cd.id                  AS day_id,
            cd.label               AS day_label,
            lt.name                AS location_name,
            sa.id                  AS schedule_assignment_id,
            ${standardsProfileSql('v')}
         FROM      dbo.shift_slot_assignments ssa
         JOIN      dbo.crew_roles            r   ON r.id   = ssa.role_id
         JOIN      dbo.volunteer_in          v   ON v.id   = ssa.volunteer_id
         JOIN      dbo.schedule_assignments  sa  ON sa.id  = ssa.schedule_assignment_id
         JOIN      dbo.shifts                sh  ON sh.id  = sa.shift_id
         JOIN      dbo.sessions              se  ON se.id  = sh.session_id
         JOIN      dbo.convention_days       cd  ON cd.id  = se.convention_day_id
         LEFT JOIN dbo.locations_tasks       lt  ON lt.id  = sa.location_task_id
         WHERE  cd.year = @year
         ORDER BY cd.id, sh.start_time, v.lastName, v.firstName`,
        (req) => { req.input('year', sql.Int, year); },
    );
    return (result.recordset || []).map((r) => ({
        volunteer_id: r.volunteer_id,
        volunteer_name: r.volunteer_name,
        role_id: r.role_id,
        role_name: r.role_name || '',
        shift_id: r.shift_id,
        shift_label: r.shift_label,
        day_id: r.day_id,
        day_label: r.day_label,
        location_name: r.location_name ?? null,
        schedule_assignment_id: r.schedule_assignment_id,
        profile: standardsProfileOf(r),
    }));
}
