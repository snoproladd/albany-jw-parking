-- =============================================================================
-- shift_double_booking.sql   (3.1.0)
-- =============================================================================
-- Which crews a shift may overlap with ("Allow double booking" in Timelines).
--
--   shift_double_booking   one row per shift + crew (scheduler_categories)
--
-- In the Scheduler, a volunteer may be placed in two overlapping shifts (the
-- conflict box offers Place Anyway) when either shift lists the other's crew.
-- Replaces the old hard-coded rule (Security and Signs could always overlap,
-- every other crew never could). Placing a person twice on one location is
-- never allowed.
--
-- A department row under row-level security (rls_department). Rows go away
-- with their shift or their crew (ON DELETE CASCADE).
--
-- Starts EMPTY (Jake, 11/30/26): from 3.1.0 no overlaps are allowed until
-- they are enabled per shift in Timelines.
--
-- Also adds 'double_booking' to schedule_violations' type check
-- (CK_<schema>_sv_type): Schedule Analysis reports allowed overlaps as that
-- informational type, because they still reduce manpower on both shifts.
--
-- Run locally first, then production (Jake runs Azure). Safe to re-run.
-- =============================================================================
SET NOCOUNT ON;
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
    IF OBJECT_ID(QUOTENAME(@schema) + N'.shifts', N'U') IS NULL
        PRINT CONCAT(@schema, ': shifts missing - skipped.');
    ELSE IF OBJECT_ID(QUOTENAME(@schema) + N'.scheduler_categories', N'U') IS NULL
        PRINT CONCAT(@schema, ': scheduler_categories missing - skipped.');
    ELSE
    BEGIN
        -- Table -----------------------------------------------------------
        IF OBJECT_ID(QUOTENAME(@schema) + N'.shift_double_booking', N'U') IS NULL
        BEGIN
            -- CAST to NVARCHAR(MAX) first so the batch is never cut at 4000 characters.
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
CREATE TABLE ' + QUOTENAME(@schema) + N'.shift_double_booking (
    shift_id       INT NOT NULL,
    category_id    INT NOT NULL,
    department_id  INT NOT NULL
        CONSTRAINT df_' + @schema + N'_sdb_department_id DEFAULT (CAST(SESSION_CONTEXT(N''department_id'') AS INT)),
    CONSTRAINT PK_' + @schema + N'_shift_double_booking PRIMARY KEY (shift_id, category_id),
    CONSTRAINT FK_' + @schema + N'_sdb_shift FOREIGN KEY (shift_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.shifts (id) ON DELETE CASCADE,
    CONSTRAINT FK_' + @schema + N'_sdb_category FOREIGN KEY (category_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.scheduler_categories (id) ON DELETE CASCADE,
    CONSTRAINT FK_' + @schema + N'_sdb_department FOREIGN KEY (department_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.departments (id)
);
CREATE INDEX IX_' + @schema + N'_sdb_category ON ' + QUOTENAME(@schema) + N'.shift_double_booking (category_id);
CREATE INDEX IX_' + @schema + N'_sdb_department ON ' + QUOTENAME(@schema) + N'.shift_double_booking (department_id);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': shift_double_booking created.');
        END
        ELSE PRINT CONCAT(@schema, ': shift_double_booking already exists.');

        -- Row-level security ---------------------------------------------
        IF OBJECT_ID(QUOTENAME(@schema) + N'.rls_department', N'SP') IS NULL
            PRINT CONCAT(@schema, ': rls_department missing - run department_rls.sql first.');
        ELSE IF EXISTS (SELECT 1 FROM sys.security_predicates sp
                        WHERE sp.object_id = OBJECT_ID(QUOTENAME(@schema) + N'.rls_department')
                          AND sp.target_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.shift_double_booking'))
            PRINT CONCAT(@schema, ': shift_double_booking already in rls_department.');
        ELSE
        BEGIN
            SET @sql = N'ALTER SECURITY POLICY ' + QUOTENAME(@schema) + N'.rls_department' + CHAR(10)
                     + N'ADD FILTER PREDICATE ' + QUOTENAME(@schema) + N'.fn_rls_department(department_id) ON '
                     + QUOTENAME(@schema) + N'.shift_double_booking,' + CHAR(10)
                     + N'ADD BLOCK PREDICATE ' + QUOTENAME(@schema) + N'.fn_rls_department(department_id) ON '
                     + QUOTENAME(@schema) + N'.shift_double_booking AFTER INSERT,' + CHAR(10)
                     + N'ADD BLOCK PREDICATE ' + QUOTENAME(@schema) + N'.fn_rls_department(department_id) ON '
                     + QUOTENAME(@schema) + N'.shift_double_booking AFTER UPDATE;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': shift_double_booking added to rls_department.');
        END

        -- Schedule Analysis: allow the 'double_booking' violation type -----
        IF OBJECT_ID(QUOTENAME(@schema) + N'.schedule_violations', N'U') IS NULL
            PRINT CONCAT(@schema, ': schedule_violations missing - type check skipped.');
        ELSE IF EXISTS (SELECT 1 FROM sys.check_constraints cc
                        WHERE cc.parent_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.schedule_violations')
                          AND cc.name = N'CK_' + @schema + N'_sv_type'
                          AND cc.definition LIKE N'%double_booking%')
            PRINT CONCAT(@schema, ': schedule_violations type check already allows double_booking.');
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
    ''understaffed'', ''daily_load'', ''coverage_gap'', ''ai_observation''
));';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': schedule_violations type check now allows double_booking.');
        END
    END
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== shift_double_booking.sql complete ===';
GO
