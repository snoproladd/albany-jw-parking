-- =============================================================================
-- schedule_violation_links.sql   (3.5.0 — Schedule Analysis "Go fix it" links)
-- =============================================================================
-- A Schedule Analysis finding links to the place it can be fixed (Scheduler or
-- Timelines). Findings already store the shift and day; a staffing finding
-- (Missing Lead, Understaffed) or a Role Requirement finding also needs the
-- location and the crew role, so the page it opens can highlight the right
-- seats:
--
--   schedule_violations.schedule_assignment_id  INT NULL   the location
--   schedule_violations.role_id                 INT NULL   the crew role
--
-- Also widens the type check (CK_<schema>_sv_type) with two set-up findings:
--   bad_shift_times      a shift that ends at or before it starts
--   duplicate_location   a location attached to a shift more than once
--
-- No foreign keys: a finding is a snapshot of one analysis run, and a location
-- or role deleted later just leaves its links pointing at nothing (the page
-- then highlights the whole shift). Findings from earlier runs keep NULL.
--
-- Run locally first, then production (Jake runs Azure) BEFORE deploying 3.5.0.
-- Safe to re-run.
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
    IF OBJECT_ID(QUOTENAME(@schema) + N'.schedule_violations', N'U') IS NULL
        PRINT CONCAT(@schema, ': schedule_violations missing - skipped.');
    ELSE
    BEGIN
        IF COL_LENGTH(QUOTENAME(@schema) + N'.schedule_violations', N'schedule_assignment_id') IS NULL
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'ALTER TABLE ' + QUOTENAME(@schema)
                + N'.schedule_violations ADD schedule_assignment_id INT NULL;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': schedule_violations.schedule_assignment_id added.');
        END
        ELSE PRINT CONCAT(@schema, ': schedule_violations.schedule_assignment_id already exists.');

        IF COL_LENGTH(QUOTENAME(@schema) + N'.schedule_violations', N'role_id') IS NULL
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'ALTER TABLE ' + QUOTENAME(@schema)
                + N'.schedule_violations ADD role_id INT NULL;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': schedule_violations.role_id added.');
        END
        ELSE PRINT CONCAT(@schema, ': schedule_violations.role_id already exists.');

        IF EXISTS (SELECT 1 FROM sys.check_constraints cc
                   WHERE cc.parent_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.schedule_violations')
                     AND cc.name = N'CK_' + @schema + N'_sv_type'
                     AND cc.definition LIKE N'%duplicate_location%')
            PRINT CONCAT(@schema, ': schedule_violations type check already allows the set-up types.');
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
    ''daily_load'', ''coverage_gap'', ''ai_observation''
));';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': schedule_violations type check now allows bad_shift_times and duplicate_location.');
        END
    END
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== schedule_violation_links.sql complete ===';
GO
