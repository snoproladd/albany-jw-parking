-- =============================================================================
-- crew_shift_texts.sql   (3.10.0 — Shift texts: end-of-shift reminders,
--                          meet-up switch, neighbours in texts, message
--                          templates; TODO #3, #4, #5 (texts), #29)
-- =============================================================================
-- 1. Per-crew reminder settings (scheduler_categories):
--      sms_meetup              BIT NOT NULL DEFAULT 1   meet-up point in the
--                                                       15-minute and end texts
--      end_reminder_on         BIT NOT NULL DEFAULT 0   end-of-shift text on
--      end_reminder_minutes    INT NOT NULL DEFAULT 10  minutes before the end
--                                                       (check 1-60)
--      sms_neighbour_contacts  BIT NOT NULL DEFAULT 0   15-minute text lists who
--                                                       you relieve; end text who
--                                                       relieves you
--    Existing crews: meet-up on (as before), the rest off.
--
-- 2. custom_messages — customizable texts (lib/customMessages.js lists
--    the keys; not Campaign Center's message_templates). category_id NULL =
--    the department's own wording; a crew id = that crew's wording. No row =
--    the built-in text. A department row under row-level security
--    (rls_department); crew rows go away with the crew.
--
-- 3. Permissions (scope_all | scope_own . area . action):
--      departments_own.messages.manage  given to every position and individual
--                                       grant holding department.manage
--      crews_all.messages.manage        given to every position and individual
--                                       grant holding eventTypes.manage
--    crews_own.messages.manage and departments_all.messages.manage are not
--    given to anyone here (convention admins hold every permission).
--
-- 4. shift_alert_log: if a check constraint limits alert_category, it is
--    rebuilt to allow 'shift_end' too (the end-of-shift text's log rows).
--
-- Run locally first, then production (Jake runs Azure) BEFORE deploying
-- 3.10.0 — the 3.10.0 code reads the new columns and table. Safe to re-run.
-- =============================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

-- Admin session: see and write every department's rows.
EXEC sp_set_session_context N'scope', N'system';
GO

DECLARE @schema SYSNAME, @sql NVARCHAR(MAX), @def NVARCHAR(MAX), @ck SYSNAME;
DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'dbo'), (N'demo')) s(name);
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    IF OBJECT_ID(QUOTENAME(@schema) + N'.scheduler_categories', N'U') IS NULL
       OR OBJECT_ID(QUOTENAME(@schema) + N'.departments', N'U') IS NULL
    BEGIN
        PRINT CONCAT(@schema, ': scheduler_categories or departments missing - skipped.');
    END
    ELSE
    BEGIN
        -- 1. Crew reminder settings --------------------------------------------
        IF COL_LENGTH(QUOTENAME(@schema) + N'.scheduler_categories', N'sms_meetup') IS NULL
        BEGIN
            SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.scheduler_categories ADD sms_meetup BIT NOT NULL '
                     + N'CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_sc_sms_meetup') + N' DEFAULT (1);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': scheduler_categories.sms_meetup added (on).');
        END
        ELSE PRINT CONCAT(@schema, ': scheduler_categories.sms_meetup already there.');

        IF COL_LENGTH(QUOTENAME(@schema) + N'.scheduler_categories', N'end_reminder_on') IS NULL
        BEGIN
            SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.scheduler_categories ADD end_reminder_on BIT NOT NULL '
                     + N'CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_sc_end_reminder_on') + N' DEFAULT (0);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': scheduler_categories.end_reminder_on added (off).');
        END
        ELSE PRINT CONCAT(@schema, ': scheduler_categories.end_reminder_on already there.');

        IF COL_LENGTH(QUOTENAME(@schema) + N'.scheduler_categories', N'end_reminder_minutes') IS NULL
        BEGIN
            SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.scheduler_categories ADD end_reminder_minutes INT NOT NULL '
                     + N'CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_sc_end_reminder_minutes') + N' DEFAULT (10);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': scheduler_categories.end_reminder_minutes added (10).');
        END
        ELSE PRINT CONCAT(@schema, ': scheduler_categories.end_reminder_minutes already there.');

        IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
                       WHERE name = N'CK_' + @schema + N'_sc_end_reminder_minutes'
                         AND parent_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.scheduler_categories'))
        BEGIN
            SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.scheduler_categories ADD CONSTRAINT '
                     + QUOTENAME(N'CK_' + @schema + N'_sc_end_reminder_minutes')
                     + N' CHECK (end_reminder_minutes BETWEEN 1 AND 60);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': check CK_', @schema, '_sc_end_reminder_minutes added.');
        END
        ELSE PRINT CONCAT(@schema, ': check CK_', @schema, '_sc_end_reminder_minutes already there.');

        IF COL_LENGTH(QUOTENAME(@schema) + N'.scheduler_categories', N'sms_neighbour_contacts') IS NULL
        BEGIN
            SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.scheduler_categories ADD sms_neighbour_contacts BIT NOT NULL '
                     + N'CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_sc_sms_neighbour_contacts') + N' DEFAULT (0);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': scheduler_categories.sms_neighbour_contacts added (off).');
        END
        ELSE PRINT CONCAT(@schema, ': scheduler_categories.sms_neighbour_contacts already there.');

        -- 2. custom_messages ---------------------------------------------------
        IF OBJECT_ID(QUOTENAME(@schema) + N'.custom_messages', N'U') IS NULL
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
CREATE TABLE ' + QUOTENAME(@schema) + N'.custom_messages (
    id             INT IDENTITY(1,1) NOT NULL
        CONSTRAINT PK_' + @schema + N'_custom_messages PRIMARY KEY,
    department_id  INT NOT NULL
        CONSTRAINT df_' + @schema + N'_cm_department_id DEFAULT (CAST(SESSION_CONTEXT(N''department_id'') AS INT)),
    category_id    INT NULL,
    template_key   NVARCHAR(60) NOT NULL,
    body           NVARCHAR(1600) NOT NULL,
    updated_by     INT NULL,
    updated_at     DATETIME2(0) NOT NULL
        CONSTRAINT df_' + @schema + N'_cm_updated_at DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_' + @schema + N'_cm_category FOREIGN KEY (category_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.scheduler_categories (id) ON DELETE CASCADE,
    CONSTRAINT FK_' + @schema + N'_cm_department FOREIGN KEY (department_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.departments (id)
);
CREATE UNIQUE INDEX UQ_' + @schema + N'_cm_key ON ' + QUOTENAME(@schema)
    + N'.custom_messages (department_id, category_id, template_key);
CREATE INDEX IX_' + @schema + N'_cm_category ON ' + QUOTENAME(@schema) + N'.custom_messages (category_id);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': custom_messages created.');
        END
        ELSE PRINT CONCAT(@schema, ': custom_messages already exists.');

        IF OBJECT_ID(QUOTENAME(@schema) + N'.rls_department', N'SP') IS NULL
            PRINT CONCAT(@schema, ': rls_department missing - run department_rls.sql first.');
        ELSE IF EXISTS (SELECT 1 FROM sys.security_predicates sp
                        WHERE sp.object_id = OBJECT_ID(QUOTENAME(@schema) + N'.rls_department')
                          AND sp.target_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.custom_messages'))
            PRINT CONCAT(@schema, ': custom_messages already in rls_department.');
        ELSE
        BEGIN
            SET @sql = N'ALTER SECURITY POLICY ' + QUOTENAME(@schema) + N'.rls_department' + CHAR(10)
                     + N'ADD FILTER PREDICATE ' + QUOTENAME(@schema) + N'.fn_rls_department(department_id) ON '
                     + QUOTENAME(@schema) + N'.custom_messages,' + CHAR(10)
                     + N'ADD BLOCK PREDICATE ' + QUOTENAME(@schema) + N'.fn_rls_department(department_id) ON '
                     + QUOTENAME(@schema) + N'.custom_messages AFTER INSERT,' + CHAR(10)
                     + N'ADD BLOCK PREDICATE ' + QUOTENAME(@schema) + N'.fn_rls_department(department_id) ON '
                     + QUOTENAME(@schema) + N'.custom_messages AFTER UPDATE;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': custom_messages added to rls_department.');
        END

        -- 3. Permissions ----------------------------------------------------------
        IF OBJECT_ID(QUOTENAME(@schema) + N'.position_permissions', N'U') IS NULL
            PRINT CONCAT(@schema, ': position_permissions missing - grants skipped.');
        ELSE
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
DECLARE @map TABLE (from_key NVARCHAR(64), to_key NVARCHAR(64));
INSERT INTO @map VALUES (N''department.manage'', N''departments_own.messages.manage''),
                        (N''eventTypes.manage'', N''crews_all.messages.manage'');

INSERT INTO ' + QUOTENAME(@schema) + N'.position_permissions (position_id, department_id, permission_key)
SELECT pp.position_id, pp.department_id, m.to_key
FROM   ' + QUOTENAME(@schema) + N'.position_permissions pp
JOIN   @map m ON m.from_key = pp.permission_key
WHERE  NOT EXISTS (SELECT 1 FROM ' + QUOTENAME(@schema) + N'.position_permissions x
                   WHERE x.position_id = pp.position_id AND x.permission_key = m.to_key);
PRINT CONCAT(''' + @schema + N': position grants added: '', @@ROWCOUNT);';
            IF OBJECT_ID(QUOTENAME(@schema) + N'.member_permissions', N'U') IS NOT NULL
                SET @sql = @sql + N'
INSERT INTO ' + QUOTENAME(@schema) + N'.member_permissions
       (volunteer_id, department_id, permission_key, granted_by_id, granted_by, expires_at, note)
SELECT mp.volunteer_id, mp.department_id, m.to_key, mp.granted_by_id, mp.granted_by,
       mp.expires_at, CONCAT(N''3.10.0: copied from '', m.from_key)
FROM   ' + QUOTENAME(@schema) + N'.member_permissions mp
JOIN   @map m ON m.from_key = mp.permission_key
WHERE  NOT EXISTS (SELECT 1 FROM ' + QUOTENAME(@schema) + N'.member_permissions x
                   WHERE x.volunteer_id = mp.volunteer_id AND x.department_id = mp.department_id
                     AND x.permission_key = m.to_key);
PRINT CONCAT(''' + @schema + N': individual grants added: '', @@ROWCOUNT);';
            SET @sql = @sql + N'
SELECT ''' + @schema + N''' AS [schema], d.name AS department, p.name AS position, pp.permission_key
FROM   ' + QUOTENAME(@schema) + N'.position_permissions pp
JOIN   ' + QUOTENAME(@schema) + N'.positions p   ON p.id = pp.position_id
JOIN   ' + QUOTENAME(@schema) + N'.departments d ON d.id = pp.department_id
WHERE  pp.permission_key IN (N''departments_own.messages.manage'', N''crews_all.messages.manage'')
ORDER  BY d.id, pp.permission_key, p.sort_order, p.name;';
            EXEC sp_executesql @sql;
        END

        -- 4. shift_alert_log category check -----------------------------------
        SET @ck = NULL; SET @def = NULL;
        SELECT TOP 1 @ck = cc.name, @def = cc.definition
        FROM   sys.check_constraints cc
        WHERE  cc.parent_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.shift_alert_log')
          AND  cc.definition LIKE N'%alert_category%';
        IF @ck IS NULL
            PRINT CONCAT(@schema, ': shift_alert_log has no alert_category check - nothing to change.');
        ELSE IF @def LIKE N'%shift_end%'
            PRINT CONCAT(@schema, ': shift_alert_log check ', @ck, ' already allows shift_end.');
        ELSE
        BEGIN
            PRINT CONCAT(@schema, ': shift_alert_log check ', @ck, ' was ', @def);
            SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.shift_alert_log DROP CONSTRAINT ' + QUOTENAME(@ck) + N';'
                     + N'ALTER TABLE ' + QUOTENAME(@schema) + N'.shift_alert_log WITH CHECK ADD CONSTRAINT ' + QUOTENAME(@ck)
                     + N' CHECK (' + @def + N' OR [alert_category]=N''shift_end'');';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': shift_alert_log check ', @ck, ' now allows shift_end.');
        END

        -- 5. What each crew has ------------------------------------------------
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT ''' + @schema + N''' AS [schema], d.name AS department, sc.name AS crew,
       sc.sms_meetup, sc.end_reminder_on, sc.end_reminder_minutes, sc.sms_neighbour_contacts
FROM   ' + QUOTENAME(@schema) + N'.scheduler_categories sc
JOIN   ' + QUOTENAME(@schema) + N'.departments d ON d.id = sc.department_id
ORDER  BY d.id, sc.sort_order, sc.name;';
        EXEC sp_executesql @sql;
    END
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== crew_shift_texts.sql complete ===';
GO
