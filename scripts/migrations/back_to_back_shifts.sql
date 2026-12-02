-- =============================================================================
-- back_to_back_shifts.sql   (3.12.0 — Back-to-back shifts in the Scheduler,
--                            TODO #1, was #6)
-- =============================================================================
-- 1. Department setting (Department Settings):
--      departments.back_to_back_gap_minutes  INT NOT NULL DEFAULT 15  (0-60)
--        Two of a person's shifts on one day are back-to-back when the second
--        starts this many minutes or less after the first ends. The Scheduler
--        marks them and Schedule Analysis reports them.
--
-- 2. Crew setting (Crews form):
--      scheduler_categories.long_stretch_hours  INT NOT NULL DEFAULT 6  (0-24)
--        A run of back-to-back shifts longer than this is a "long stretch".
--        0 = no limit for this crew (e.g. Security, whose shifts run long on
--        purpose).
--
-- 3. Schedule Analysis: widens the finding type check (CK_<schema>_sv_type)
--    with back_to_back and long_stretch.
--
-- Run locally first, then production (Jake runs Azure) BEFORE deploying
-- 3.12.0 — the 3.12.0 code reads both columns and saves the new finding
-- types. Safe to re-run.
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
    -- 1. departments.back_to_back_gap_minutes ---------------------------------
    IF OBJECT_ID(QUOTENAME(@schema) + N'.departments', N'U') IS NULL
        PRINT CONCAT(@schema, ': departments missing - skipped.');
    ELSE
    BEGIN
        IF COL_LENGTH(QUOTENAME(@schema) + N'.departments', N'back_to_back_gap_minutes') IS NULL
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) +
                N'ALTER TABLE ' + QUOTENAME(@schema) + N'.departments ADD back_to_back_gap_minutes INT NOT NULL ' +
                N'CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_departments_b2b_gap') + N' DEFAULT (15);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': departments.back_to_back_gap_minutes added (default 15).');
        END
        ELSE
            PRINT CONCAT(@schema, ': departments.back_to_back_gap_minutes already there.');

        IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
                       WHERE name = N'CK_' + @schema + N'_departments_b2b_gap'
                         AND parent_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.departments'))
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) +
                N'ALTER TABLE ' + QUOTENAME(@schema) + N'.departments ADD CONSTRAINT ' +
                QUOTENAME(N'CK_' + @schema + N'_departments_b2b_gap') +
                N' CHECK (back_to_back_gap_minutes BETWEEN 0 AND 60);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': check CK_', @schema, '_departments_b2b_gap added.');
        END
        ELSE
            PRINT CONCAT(@schema, ': check CK_', @schema, '_departments_b2b_gap already there.');
    END

    -- 2. scheduler_categories.long_stretch_hours --------------------------------
    IF OBJECT_ID(QUOTENAME(@schema) + N'.scheduler_categories', N'U') IS NULL
        PRINT CONCAT(@schema, ': scheduler_categories missing - skipped.');
    ELSE
    BEGIN
        IF COL_LENGTH(QUOTENAME(@schema) + N'.scheduler_categories', N'long_stretch_hours') IS NULL
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) +
                N'ALTER TABLE ' + QUOTENAME(@schema) + N'.scheduler_categories ADD long_stretch_hours INT NOT NULL ' +
                N'CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_sc_long_stretch') + N' DEFAULT (6);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': scheduler_categories.long_stretch_hours added (default 6).');
        END
        ELSE
            PRINT CONCAT(@schema, ': scheduler_categories.long_stretch_hours already there.');

        IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
                       WHERE name = N'CK_' + @schema + N'_sc_long_stretch'
                         AND parent_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.scheduler_categories'))
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) +
                N'ALTER TABLE ' + QUOTENAME(@schema) + N'.scheduler_categories ADD CONSTRAINT ' +
                QUOTENAME(N'CK_' + @schema + N'_sc_long_stretch') +
                N' CHECK (long_stretch_hours BETWEEN 0 AND 24);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': check CK_', @schema, '_sc_long_stretch added.');
        END
        ELSE
            PRINT CONCAT(@schema, ': check CK_', @schema, '_sc_long_stretch already there.');
    END

    -- 3. schedule_violations type check -------------------------------------------
    IF OBJECT_ID(QUOTENAME(@schema) + N'.schedule_violations', N'U') IS NULL
        PRINT CONCAT(@schema, ': schedule_violations missing - skipped.');
    ELSE IF EXISTS (SELECT 1 FROM sys.check_constraints cc
                    WHERE cc.parent_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.schedule_violations')
                      AND cc.name = N'CK_' + @schema + N'_sv_type'
                      AND cc.definition LIKE N'%long_stretch%')
        PRINT CONCAT(@schema, ': schedule_violations type check already allows back_to_back and long_stretch.');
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
    ''back_to_back'', ''long_stretch'',
    ''daily_load'', ''coverage_gap'', ''ai_observation''
));';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': schedule_violations type check now allows back_to_back and long_stretch.');
    END

    -- 4. What each department and crew has ---------------------------------------
    IF COL_LENGTH(QUOTENAME(@schema) + N'.departments', N'back_to_back_gap_minutes') IS NOT NULL
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT ''' + @schema + N''' AS [schema], d.id, d.name AS department, d.back_to_back_gap_minutes
FROM   ' + QUOTENAME(@schema) + N'.departments d
ORDER  BY d.id;';
        EXEC sp_executesql @sql;
    END
    IF COL_LENGTH(QUOTENAME(@schema) + N'.scheduler_categories', N'long_stretch_hours') IS NOT NULL
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT ''' + @schema + N''' AS [schema], sc.department_id, sc.id, sc.name AS crew, sc.long_stretch_hours
FROM   ' + QUOTENAME(@schema) + N'.scheduler_categories sc
ORDER  BY sc.department_id, sc.sort_order, sc.name;';
        EXEC sp_executesql @sql;
    END

    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== back_to_back_shifts.sql complete ===';
GO
