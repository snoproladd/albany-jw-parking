-- =============================================================================
-- crew_role_not_needed.sql   (3.16.2 — a department-wide role not needed on a crew)
-- =============================================================================
-- crew_role_overrides.not_needed (BIT, default 0): on Department Settings →
-- Roles, a crew can mark a department-wide role "Not needed" (for example a
-- lead role a desk crew doesn't have). Such a role isn't offered for that
-- crew's locations in Timelines, new locations don't get its seats, and it
-- isn't picked as the crew's default role for its tier. Seats it already
-- has stay until removed in Timelines.
--
-- A row marked not needed with no duties text of its own keeps duties = ''
-- (the column stays NOT NULL); the app treats '' as "use the role's own".
--
-- Run locally first, then production (Jake runs Azure) BEFORE deploying
-- 3.16.2. Additive; safe to re-run.
-- =============================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

EXEC sp_set_session_context N'scope', N'system';
GO

DECLARE @schema SYSNAME, @sql NVARCHAR(MAX);
DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'dbo'), (N'demo')) s(name);
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    IF OBJECT_ID(QUOTENAME(@schema) + N'.crew_role_overrides', N'U') IS NULL
        PRINT CONCAT(@schema, ': crew_role_overrides missing - skipped.');
    ELSE IF COL_LENGTH(QUOTENAME(@schema) + N'.crew_role_overrides', N'not_needed') IS NULL
    BEGIN
        SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.crew_role_overrides ADD not_needed BIT NOT NULL
            CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_cro_not_needed') + N' DEFAULT (0);';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': crew_role_overrides.not_needed added.');
    END
    ELSE PRINT CONCAT(@schema, ': crew_role_overrides.not_needed already exists.');

    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== crew_role_not_needed.sql complete ===';
