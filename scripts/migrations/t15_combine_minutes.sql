-- =============================================================================
-- t15_combine_minutes.sql   (3.9.0 — Combined 15-minute reminders, TODO #23)
-- =============================================================================
-- Adds one department setting, edited on Department Settings:
--
--   departments.t15_combine_minutes   INT NOT NULL DEFAULT 30
--
-- A volunteer whose crew shifts start within this many minutes of each other
-- gets ONE 15-minute reminder text listing them all, sent 15 minutes before
-- the first (lib/alertScheduler.js). 0 = combine only shifts that start at
-- the same time. The app accepts 0-60. Meetings always get their own text.
--
-- Existing departments get 30 (the column default). A check constraint
-- CK_<schema>_departments_t15_combine keeps the value between 0 and 60.
--
-- Run locally first, then production (Jake runs Azure) BEFORE deploying
-- 3.9.0 — the 3.9.0 Department Settings page reads and saves the column.
-- (The alert scheduler falls back to 30 if the column is missing.)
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
    IF OBJECT_ID(QUOTENAME(@schema) + N'.departments', N'U') IS NULL
    BEGIN
        PRINT CONCAT(@schema, ': departments missing - skipped.');
    END
    ELSE
    BEGIN
        -- 1. Column (existing rows get the default) --------------------------
        IF COL_LENGTH(QUOTENAME(@schema) + N'.departments', N't15_combine_minutes') IS NULL
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) +
                N'ALTER TABLE ' + QUOTENAME(@schema) + N'.departments ADD t15_combine_minutes INT NOT NULL ' +
                N'CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_departments_t15_combine') + N' DEFAULT (30);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': departments.t15_combine_minutes added (default 30).');
        END
        ELSE
            PRINT CONCAT(@schema, ': departments.t15_combine_minutes already there.');

        -- 2. Range check (separate batch: the new column must exist at compile)
        IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
                       WHERE name = N'CK_' + @schema + N'_departments_t15_combine'
                         AND parent_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.departments'))
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) +
                N'ALTER TABLE ' + QUOTENAME(@schema) + N'.departments ADD CONSTRAINT ' +
                QUOTENAME(N'CK_' + @schema + N'_departments_t15_combine') +
                N' CHECK (t15_combine_minutes BETWEEN 0 AND 60);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': check CK_', @schema, '_departments_t15_combine added.');
        END
        ELSE
            PRINT CONCAT(@schema, ': check CK_', @schema, '_departments_t15_combine already there.');

        -- 3. What each department has -------------------------------------------
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT ''' + @schema + N''' AS [schema], d.id, d.name AS department, d.t15_combine_minutes
FROM   ' + QUOTENAME(@schema) + N'.departments d
ORDER  BY d.id;';
        EXEC sp_executesql @sql;
    END
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== t15_combine_minutes.sql complete ===';
GO
