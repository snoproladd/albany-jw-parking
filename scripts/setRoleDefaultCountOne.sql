-- =============================================================================
-- setRoleDefaultCountOne.sql   (2026-12-04, one-off; Jake: "default count for
-- all roles should be 1")
-- =============================================================================
-- Sets crew_roles.default_count = 1 for every role (all departments, active
-- and retired, deleted ones included so a restore keeps the same value), and
-- makes 1 the column default for new roles, in both schemas.
--
-- default_count is only what a NEW location gets of each role (Timelines);
-- the seat numbers of existing locations (shift_role_slots) don't change.
--
-- Run locally first, then production (Jake runs Azure). Safe to re-run.
-- =============================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

EXEC sp_set_session_context N'scope', N'system';
GO

DECLARE @schema SYSNAME, @sql NVARCHAR(MAX), @n INT, @df SYSNAME;
DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'dbo'), (N'demo')) s(name);
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    IF OBJECT_ID(QUOTENAME(@schema) + N'.crew_roles', N'U') IS NULL
    BEGIN
        PRINT CONCAT(@schema, ': crew_roles missing - skipped.');
        FETCH NEXT FROM schema_cursor INTO @schema;
        CONTINUE;
    END

    -- 1. Every role's default count to 1.
    SET @sql = N'UPDATE ' + QUOTENAME(@schema) + N'.crew_roles SET default_count = 1 WHERE default_count <> 1; SET @n = @@ROWCOUNT;';
    EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
    PRINT CONCAT(@schema, ': ', @n, ' role(s) set to a default count of 1.');

    -- 2. New roles default to 1: replace the column's default constraint.
    SET @df = NULL;
    SELECT @df = dc.name
    FROM sys.default_constraints dc
    JOIN sys.columns c ON c.object_id = dc.parent_object_id AND c.column_id = dc.parent_column_id
    WHERE dc.parent_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.crew_roles') AND c.name = N'default_count';
    IF @df IS NOT NULL
    BEGIN
        SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.crew_roles DROP CONSTRAINT ' + QUOTENAME(@df) + N';';
        EXEC sp_executesql @sql;
    END
    SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.crew_roles ADD CONSTRAINT '
             + QUOTENAME(N'df_' + @schema + N'_cr_default_count') + N' DEFAULT (1) FOR default_count;';
    EXEC sp_executesql @sql;
    PRINT CONCAT(@schema, ': new roles now default to 1.');

    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== setRoleDefaultCountOne.sql complete ===';
GO
