-- =============================================================================
-- account_switches.sql   (3.14.0 — Basic-account switch, full account to
--                         schedule, phone-sharing consent message;
--                         TODO #9 + #10)
-- =============================================================================
-- 1. Convention settings (new table, convention-wide, no department):
--      convention_settings (setting_key, setting_value, updated_at, updated_by)
--      Seeded: accounts.basic_enabled = '0'  (basic accounts off: new sign-ups
--      must make a password; System Variables → Accounts turns them back on).
--
-- 2. Department setting (Department Settings → Messaging → Scheduling):
--      departments.schedule_requires_account  BIT NOT NULL DEFAULT 0
--        On: nobody without a full account (a password) can be placed on
--        the department's Scheduler. Turned on here for Parking (id 1).
--
-- 3. Phone-sharing consent:
--      volunteer_in.share_phone_answered_at  DATETIME2 NULL
--        When the person last answered the phone-sharing question
--        (registration or My Account). Set by the 3.14.0 code from now on.
--      phone_consent_messages (volunteer_id, year, trigger_source, channels,
--        sent_at)  (new table)
--        One row per person per convention year once the consent message
--        has gone out, so it is never sent twice in a year.
--
-- 4. Schedule Analysis: widens the finding type check (CK_<schema>_sv_type)
--    with no_account.
--
-- 5. Account labels: anyone with a password is an Enhanced account
--    (accountType = 'registered'). Before 3.14.0, a password set through
--    /upgrade or a reset link left the label 'non-registered', and sign-in
--    (registered only) never found them — 10 people on 12/3/2026. Lists
--    each person it changes.
--
-- Run locally first, then production (Jake runs Azure) BEFORE deploying
-- 3.14.0 — the 3.14.0 code reads all of these. Safe to re-run.
-- =============================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

-- Admin session: see and write every department's rows.
EXEC sp_set_session_context N'scope', N'system';
GO

DECLARE @schema SYSNAME, @sql NVARCHAR(MAX);
DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'dbo'), (N'demo')) s(name);
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    IF SCHEMA_ID(@schema) IS NULL
    BEGIN
        PRINT CONCAT(@schema, ': schema missing - skipped.');
        FETCH NEXT FROM schema_cursor INTO @schema;
        CONTINUE;
    END

    -- 1. convention_settings ---------------------------------------------------
    IF OBJECT_ID(QUOTENAME(@schema) + N'.convention_settings', N'U') IS NULL
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
CREATE TABLE ' + QUOTENAME(@schema) + N'.convention_settings (
    setting_key    NVARCHAR(100) NOT NULL,
    setting_value  NVARCHAR(400) NOT NULL,
    updated_at     DATETIME2(0)  NOT NULL CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_cs_updated_at') + N' DEFAULT SYSUTCDATETIME(),
    updated_by     INT           NULL,
    CONSTRAINT ' + QUOTENAME(N'PK_' + @schema + N'_convention_settings') + N' PRIMARY KEY (setting_key)
);';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': convention_settings created.');
    END
    ELSE
        PRINT CONCAT(@schema, ': convention_settings already there.');

    SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
IF NOT EXISTS (SELECT 1 FROM ' + QUOTENAME(@schema) + N'.convention_settings WHERE setting_key = N''accounts.basic_enabled'')
BEGIN
    INSERT INTO ' + QUOTENAME(@schema) + N'.convention_settings (setting_key, setting_value) VALUES (N''accounts.basic_enabled'', N''0'');
    PRINT ''' + @schema + N': accounts.basic_enabled seeded (0 = basic accounts off).'';
END
ELSE
    PRINT ''' + @schema + N': accounts.basic_enabled already set - left as it is.'';';
    EXEC sp_executesql @sql;

    -- 2. departments.schedule_requires_account ---------------------------------
    IF OBJECT_ID(QUOTENAME(@schema) + N'.departments', N'U') IS NULL
        PRINT CONCAT(@schema, ': departments missing - skipped.');
    ELSE IF COL_LENGTH(QUOTENAME(@schema) + N'.departments', N'schedule_requires_account') IS NULL
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) +
            N'ALTER TABLE ' + QUOTENAME(@schema) + N'.departments ADD schedule_requires_account BIT NOT NULL ' +
            N'CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_departments_sched_acct') + N' DEFAULT (0);';
        EXEC sp_executesql @sql;
        -- Parking (id 1) requires a full account from the start. Only when the
        -- column is new, so a later change on Department Settings stays.
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) +
            N'UPDATE ' + QUOTENAME(@schema) + N'.departments SET schedule_requires_account = 1 WHERE id = 1;';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': departments.schedule_requires_account added (on for department 1).');
    END
    ELSE
        PRINT CONCAT(@schema, ': departments.schedule_requires_account already there.');

    -- 3a. volunteer_in.share_phone_answered_at ---------------------------------
    IF OBJECT_ID(QUOTENAME(@schema) + N'.volunteer_in', N'U') IS NULL
        PRINT CONCAT(@schema, ': volunteer_in missing - skipped.');
    ELSE IF COL_LENGTH(QUOTENAME(@schema) + N'.volunteer_in', N'share_phone_answered_at') IS NULL
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) +
            N'ALTER TABLE ' + QUOTENAME(@schema) + N'.volunteer_in ADD share_phone_answered_at DATETIME2(0) NULL;';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': volunteer_in.share_phone_answered_at added.');
    END
    ELSE
        PRINT CONCAT(@schema, ': volunteer_in.share_phone_answered_at already there.');

    -- 3b. phone_consent_messages -----------------------------------------------
    IF OBJECT_ID(QUOTENAME(@schema) + N'.phone_consent_messages', N'U') IS NULL
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
CREATE TABLE ' + QUOTENAME(@schema) + N'.phone_consent_messages (
    volunteer_id    INT           NOT NULL,
    year            INT           NOT NULL,
    department_id   INT           NULL,
    trigger_source  NVARCHAR(20)  NOT NULL,
    channels        NVARCHAR(20)  NULL,
    sent_at         DATETIME2(0)  NOT NULL CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_pcm_sent_at') + N' DEFAULT SYSUTCDATETIME(),
    CONSTRAINT ' + QUOTENAME(N'PK_' + @schema + N'_phone_consent_messages') + N' PRIMARY KEY (volunteer_id, year)
);';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': phone_consent_messages created.');
    END
    ELSE
        PRINT CONCAT(@schema, ': phone_consent_messages already there.');

    -- 4. schedule_violations type check ----------------------------------------
    IF OBJECT_ID(QUOTENAME(@schema) + N'.schedule_violations', N'U') IS NULL
        PRINT CONCAT(@schema, ': schedule_violations missing - skipped.');
    ELSE IF EXISTS (SELECT 1 FROM sys.check_constraints cc
                    WHERE cc.parent_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.schedule_violations')
                      AND cc.name = N'CK_' + @schema + N'_sv_type'
                      AND cc.definition LIKE N'%no_account%')
        PRINT CONCAT(@schema, ': schedule_violations type check already allows no_account.');
    ELSE
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
IF EXISTS (SELECT 1 FROM sys.check_constraints
           WHERE parent_object_id = OBJECT_ID(N''' + QUOTENAME(@schema) + N'.schedule_violations'')
             AND name = N''CK_' + @schema + N'_sv_type'')
    ALTER TABLE ' + QUOTENAME(@schema) + N'.schedule_violations DROP CONSTRAINT CK_' + @schema + N'_sv_type;
ALTER TABLE ' + QUOTENAME(@schema) + N'.schedule_violations ADD CONSTRAINT CK_' + @schema + N'_sv_type CHECK (violation_type IN (
    ''time_overlap'', ''double_booking'', ''blackout_violation'',
    ''pre_session_overload'', ''post_session_overload'',
    ''understaffed'', ''missing_lead'', ''role_requirement'',
    ''bad_shift_times'', ''duplicate_location'',
    ''back_to_back'', ''long_stretch'', ''no_account'',
    ''daily_load'', ''coverage_gap'', ''ai_observation''
));';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': schedule_violations type check now allows no_account.');
    END

    -- 5. Account labels: a password means an Enhanced account ---------------
    IF OBJECT_ID(QUOTENAME(@schema) + N'.volunteer_in', N'U') IS NOT NULL
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
DECLARE @fixed TABLE (id INT, firstName NVARCHAR(100), lastName NVARCHAR(100), email NVARCHAR(255), was NVARCHAR(50));
UPDATE ' + QUOTENAME(@schema) + N'.volunteer_in
SET    accountType = ''registered''
OUTPUT inserted.id, inserted.firstName, inserted.lastName, inserted.email, deleted.accountType
INTO   @fixed (id, firstName, lastName, email, was)
WHERE  passwordHash IS NOT NULL
  AND  (accountType IS NULL OR accountType <> ''registered'');
DECLARE @n INT = (SELECT COUNT(*) FROM @fixed);
PRINT CONCAT(''' + @schema + N': '', @n, '' account(s) with a password now marked registered (Enhanced).'');
IF EXISTS (SELECT 1 FROM @fixed)
    SELECT ''' + @schema + N''' AS [schema], id, firstName, lastName, email, was AS was_account_type
    FROM @fixed ORDER BY lastName, firstName;';
        EXEC sp_executesql @sql;
    END

    -- 6. What each department has, and the switch ----------------------------
    IF COL_LENGTH(QUOTENAME(@schema) + N'.departments', N'schedule_requires_account') IS NOT NULL
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT ''' + @schema + N''' AS [schema], d.id, d.name AS department, d.schedule_requires_account
FROM   ' + QUOTENAME(@schema) + N'.departments d
ORDER  BY d.id;';
        EXEC sp_executesql @sql;
    END
    IF OBJECT_ID(QUOTENAME(@schema) + N'.convention_settings', N'U') IS NOT NULL
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT ''' + @schema + N''' AS [schema], setting_key, setting_value
FROM   ' + QUOTENAME(@schema) + N'.convention_settings
ORDER  BY setting_key;';
        EXEC sp_executesql @sql;
    END

    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== account_switches.sql complete ===';
GO
