-- =============================================================================
-- congregations_manage.sql   (3.26.0 - the Congregations page)
-- =============================================================================
-- Adds to congregations:
--   attending    offered when someone chooses their congregation. On for every
--                congregation already on the list.
--   updated_at / updated_by   last change on the Congregations page
-- and a rule that the same name and state can't be on the list twice
-- (UQ_<schema>_congregations_name_state; blank rows are left out of it).
--
-- If the same name and state is already there twice, it lists them, changes
-- nothing in that schema, and ends with an error. Remove the extra rows, then
-- run it again.
--
-- Run BEFORE deploying 3.26.0 (local first, then the server; back up first):
-- the new code reads the new column. Only adds; safe to re-run.
-- Run sqlcmd with -I (quoted identifiers) and -b (stop on an error).
-- =============================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

DECLARE @schema SYSNAME, @table NVARCHAR(300), @sql NVARCHAR(MAX), @duplicates INT, @problems INT = 0;
DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'dbo'), (N'demo')) s(name);
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @table = QUOTENAME(@schema) + N'.congregations';
    IF OBJECT_ID(@table, N'U') IS NULL
        PRINT CONCAT(@schema, ': congregations missing - skipped.');
    ELSE
    BEGIN
        SET @sql = N'SELECT @n = COUNT(*) FROM (SELECT Congregation FROM ' + @table + N'
                     WHERE Congregation IS NOT NULL AND Congregation <> N''''
                     GROUP BY Congregation, State HAVING COUNT(*) > 1) d;';
        EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @duplicates OUTPUT;

        IF @duplicates > 0
        BEGIN
            PRINT CONCAT(@schema, ': on the list more than once - nothing changed in this schema:');
            SET @sql = N'SELECT Congregation, State, COUNT(*) AS times FROM ' + @table + N'
                         WHERE Congregation IS NOT NULL AND Congregation <> N''''
                         GROUP BY Congregation, State HAVING COUNT(*) > 1 ORDER BY Congregation;';
            EXEC sp_executesql @sql;
            SET @problems += 1;
        END
        ELSE
        BEGIN
            IF COL_LENGTH(@table, N'attending') IS NULL
            BEGIN
                SET @sql = N'ALTER TABLE ' + @table + N' ADD attending BIT NOT NULL
                             CONSTRAINT DF_' + @schema + N'_congregations_attending DEFAULT (1) WITH VALUES;';
                EXEC sp_executesql @sql;
                PRINT CONCAT(@schema, ': attending added.');
            END
            ELSE PRINT CONCAT(@schema, ': attending already there.');

            IF COL_LENGTH(@table, N'updated_at') IS NULL
            BEGIN
                SET @sql = N'ALTER TABLE ' + @table + N' ADD updated_at DATETIME2(0) NULL;';
                EXEC sp_executesql @sql;
            END
            IF COL_LENGTH(@table, N'updated_by') IS NULL
            BEGIN
                SET @sql = N'ALTER TABLE ' + @table + N' ADD updated_by NVARCHAR(100) NULL;';
                EXEC sp_executesql @sql;
            END

            IF NOT EXISTS (SELECT 1 FROM sys.indexes
                           WHERE object_id = OBJECT_ID(@table) AND name = N'UQ_' + @schema + N'_congregations_name_state')
            BEGIN
                SET @sql = N'CREATE UNIQUE INDEX UQ_' + @schema + N'_congregations_name_state
                             ON ' + @table + N' (Congregation, State)
                             WHERE Congregation IS NOT NULL AND Congregation <> N'''';';
                EXEC sp_executesql @sql;
                PRINT CONCAT(@schema, ': one of each name and state.');
            END
        END

        -- For checking: how many, and any state that isn't two letters.
        SET @sql = N'SELECT N''' + @schema + N''' AS schema_name,
                            SUM(CASE WHEN Congregation IS NOT NULL AND Congregation <> N'''' THEN 1 ELSE 0 END) AS congregations,
                            SUM(CASE WHEN Congregation IS NULL OR Congregation = N'''' THEN 1 ELSE 0 END) AS blank_rows,
                            SUM(CASE WHEN Congregation <> N'''' AND LEN(ISNULL(State, N'''')) <> 2 THEN 1 ELSE 0 END) AS odd_states
                     FROM ' + @table + N';';
        EXEC sp_executesql @sql;
    END
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;

IF @problems > 0
    RAISERROR(N'congregations_manage.sql: remove the duplicates listed above, then run it again.', 16, 1);
ELSE
    PRINT '=== congregations_manage.sql complete ===';
GO
