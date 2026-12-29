-- =============================================================================
-- whats_new.sql   (3.28.0 - What's New page and dashboard notice)
-- =============================================================================
-- Adds volunteer_in.last_seen_version: the newest update this person has seen.
-- Empty for everyone now, so each person gets one notice about the recent
-- updates. New accounts start at the current version.
--
-- Run BEFORE deploying 3.28.0 (local first, then the server; back up first):
-- signing up writes the new column. Only adds; safe to re-run.
-- Run sqlcmd with -I (quoted identifiers) and -b (stop on an error).
-- =============================================================================
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

DECLARE @schema SYSNAME, @table NVARCHAR(300), @sql NVARCHAR(MAX);
DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'dbo'), (N'demo')) s(name);
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @table = QUOTENAME(@schema) + N'.volunteer_in';
    IF OBJECT_ID(@table, N'U') IS NULL
        PRINT CONCAT(@schema, ': volunteer_in missing - skipped.');
    ELSE IF COL_LENGTH(@table, N'last_seen_version') IS NOT NULL
        PRINT CONCAT(@schema, ': last_seen_version already there.');
    ELSE
    BEGIN
        SET @sql = N'ALTER TABLE ' + @table + N' ADD last_seen_version NVARCHAR(20) NULL;';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': last_seen_version added.');
    END
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
PRINT '=== whats_new.sql complete ===';
GO
