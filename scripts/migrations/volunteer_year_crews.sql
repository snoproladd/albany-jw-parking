-- =============================================================================
-- volunteer_year_crews.sql   (3.18.0 — crews per convention year)
-- =============================================================================
-- Crew membership (volunteer_crews) is not reset when a year closes, so after
-- the next change nobody could tell who was on which crew in a past year.
-- From 3.18.0 the rollover (startConventionYear, step 1b) copies
-- volunteer_crews into this table for the closing year:
--
--   volunteer_year_crews   one row per volunteer + year + crew
--
-- Read by the past-year Scheduler pool (?year=) and the Reports page's crew
-- staffing chart for a closed year, together with volunteer_year_status
-- (was_active).
--
-- Table only: years closed before 3.18.0 are filled by a one-off script.
-- A department row under row-level security (rls_department). Rows go away
-- with their volunteer or their crew (ON DELETE CASCADE, as volunteer_crews).
--
-- Run locally first, then production (Jake runs Azure) BEFORE deploying
-- 3.18.0. Additive; safe to re-run.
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
    IF OBJECT_ID(QUOTENAME(@schema) + N'.volunteer_crews', N'U') IS NULL
        PRINT CONCAT(@schema, ': volunteer_crews missing - run volunteer_crews.sql first.');
    ELSE
    BEGIN
        -- 1. volunteer_year_crews --------------------------------------------
        IF OBJECT_ID(QUOTENAME(@schema) + N'.volunteer_year_crews', N'U') IS NULL
        BEGIN
            -- CAST to NVARCHAR(MAX) first so the batch is never cut at 4000 characters.
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
CREATE TABLE ' + QUOTENAME(@schema) + N'.volunteer_year_crews (
    volunteer_id   INT NOT NULL,
    year           INT NOT NULL,
    category_id    INT NOT NULL,
    department_id  INT NOT NULL,
    snapshot_at    DATETIME2(0) NOT NULL
        CONSTRAINT df_' + @schema + N'_vyc_snapshot_at DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT PK_' + @schema + N'_volunteer_year_crews PRIMARY KEY (volunteer_id, year, category_id),
    CONSTRAINT FK_' + @schema + N'_vyc_volunteer FOREIGN KEY (volunteer_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.volunteer_in (id) ON DELETE CASCADE,
    CONSTRAINT FK_' + @schema + N'_vyc_category FOREIGN KEY (category_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.scheduler_categories (id) ON DELETE CASCADE,
    CONSTRAINT FK_' + @schema + N'_vyc_department FOREIGN KEY (department_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.departments (id)
);
CREATE INDEX IX_' + @schema + N'_vyc_year_department ON ' + QUOTENAME(@schema) + N'.volunteer_year_crews (year, department_id);
CREATE INDEX IX_' + @schema + N'_vyc_category ON ' + QUOTENAME(@schema) + N'.volunteer_year_crews (category_id);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': volunteer_year_crews created.');
        END
        ELSE PRINT CONCAT(@schema, ': volunteer_year_crews already exists.');

        -- 2. Row-level security ---------------------------------------------
        IF OBJECT_ID(QUOTENAME(@schema) + N'.rls_department', N'SP') IS NULL
            PRINT CONCAT(@schema, ': rls_department missing - run department_rls.sql first.');
        ELSE IF EXISTS (SELECT 1 FROM sys.security_predicates sp
                        WHERE sp.object_id = OBJECT_ID(QUOTENAME(@schema) + N'.rls_department')
                          AND sp.target_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.volunteer_year_crews'))
            PRINT CONCAT(@schema, ': volunteer_year_crews already in rls_department.');
        ELSE
        BEGIN
            SET @sql = N'ALTER SECURITY POLICY ' + QUOTENAME(@schema) + N'.rls_department' + CHAR(10)
                     + N'ADD FILTER PREDICATE ' + QUOTENAME(@schema) + N'.fn_rls_department(department_id) ON '
                     + QUOTENAME(@schema) + N'.volunteer_year_crews,' + CHAR(10)
                     + N'ADD BLOCK PREDICATE ' + QUOTENAME(@schema) + N'.fn_rls_department(department_id) ON '
                     + QUOTENAME(@schema) + N'.volunteer_year_crews AFTER INSERT,' + CHAR(10)
                     + N'ADD BLOCK PREDICATE ' + QUOTENAME(@schema) + N'.fn_rls_department(department_id) ON '
                     + QUOTENAME(@schema) + N'.volunteer_year_crews AFTER UPDATE;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': volunteer_year_crews added to rls_department.');
        END
    END
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== volunteer_year_crews.sql complete ===';
GO
