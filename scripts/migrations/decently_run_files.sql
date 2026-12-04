-- =============================================================================
-- decently_run_files.sql   (3.17.0 — each Decently run keeps its file)
-- =============================================================================
-- Every Decently export and import keeps the CSV itself in Azure Blob Storage
-- (private container decently-files, served only through the app). The run's
-- row in decently_runs points at it:
--   blob_name        NVARCHAR(300) NULL  [demo/]<department>/<year>/<run id>-<kind>.csv
--   file_bytes       INT NULL            size of the stored file
--   file_removed_at  DATETIME2(0) NULL   when the rollover removed it
-- When a rollover closes a year, that year's files are deleted and its
-- decently_run_people rows removed (the runs and their counts stay).
--
-- Run locally first, then production (Jake runs Azure) BEFORE deploying
-- 3.17.0. Additive; safe to re-run.
-- =============================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

EXEC sp_set_session_context N'scope', N'system';
GO

DECLARE @schema SYSNAME, @sql NVARCHAR(MAX), @table NVARCHAR(300);
DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'dbo'), (N'demo')) s(name);
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @table = QUOTENAME(@schema) + N'.decently_runs';
    IF OBJECT_ID(@table, N'U') IS NULL
        PRINT CONCAT(@schema, ': decently_runs missing - skipped.');
    ELSE
    BEGIN
        IF COL_LENGTH(@table, N'blob_name') IS NULL
        BEGIN
            SET @sql = N'ALTER TABLE ' + @table + N' ADD blob_name NVARCHAR(300) NULL;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': decently_runs.blob_name added.');
        END
        ELSE PRINT CONCAT(@schema, ': decently_runs.blob_name already exists.');

        IF COL_LENGTH(@table, N'file_bytes') IS NULL
        BEGIN
            SET @sql = N'ALTER TABLE ' + @table + N' ADD file_bytes INT NULL;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': decently_runs.file_bytes added.');
        END
        ELSE PRINT CONCAT(@schema, ': decently_runs.file_bytes already exists.');

        IF COL_LENGTH(@table, N'file_removed_at') IS NULL
        BEGIN
            SET @sql = N'ALTER TABLE ' + @table + N' ADD file_removed_at DATETIME2(0) NULL;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': decently_runs.file_removed_at added.');
        END
        ELSE PRINT CONCAT(@schema, ': decently_runs.file_removed_at already exists.');
    END

    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== decently_run_files.sql complete ===';
