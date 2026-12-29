-- =============================================================================
-- details_check.sql   (3.27.0 - yearly details check, new congregation list)
-- =============================================================================
-- Adds:
--   volunteer_in.details_checked_year / _at / _by
--                the convention year this person last confirmed their details
--                for, when, and who confirmed (themselves, or oversight)
--   congregations.last_attending
--                was attending before the list was last started over
--
-- First run only: people who finished signing up since the active convention
-- year was started count as checked for it. Everyone else is asked at their
-- next sign-in.
--
-- Run BEFORE deploying 3.27.0, after congregations_manage.sql (local first,
-- then the server; back up first): the new code reads the new columns. Only
-- adds; safe to re-run.
-- Run sqlcmd with -I (quoted identifiers) and -b (stop on an error).
-- =============================================================================
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

-- volunteer_in is under row-level security: without this the update sees nobody.
EXEC sp_set_session_context @key = N'scope', @value = N'system';
GO

DECLARE @schema SYSNAME, @people NVARCHAR(300), @list NVARCHAR(300), @sql NVARCHAR(MAX), @n INT;
DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'dbo'), (N'demo')) s(name);
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @people = QUOTENAME(@schema) + N'.volunteer_in';
    SET @list   = QUOTENAME(@schema) + N'.congregations';

    IF OBJECT_ID(@people, N'U') IS NULL
        PRINT CONCAT(@schema, ': volunteer_in missing - skipped.');
    ELSE IF COL_LENGTH(@people, N'details_checked_year') IS NOT NULL
        PRINT CONCAT(@schema, ': details_checked_year already there.');
    ELSE
    BEGIN
        -- One transaction, so a failed first run can simply be run again.
        BEGIN TRANSACTION;
        SET @sql = N'ALTER TABLE ' + @people + N' ADD
                         details_checked_year INT NULL,
                         details_checked_at   DATETIME2(0) NULL,
                         details_checked_by   NVARCHAR(100) NULL;';
        EXEC sp_executesql @sql;
        SET @sql = N'UPDATE v
                     SET    details_checked_year = y.year,
                            details_checked_at   = v.registration_completed_at,
                            details_checked_by   = N''sign-up''
                     FROM   ' + @people + N' v
                     JOIN   ' + QUOTENAME(@schema) + N'.convention_years y ON y.status = ''active''
                     WHERE  v.registration_status = ''completed''
                       AND  v.registration_completed_at >= y.started_at;
                     SET @n = @@ROWCOUNT;';
        EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
        COMMIT TRANSACTION;
        PRINT CONCAT(@schema, ': details check added; ', @n, ' new sign-up(s) this year count as checked.');
    END

    IF OBJECT_ID(@list, N'U') IS NULL
        PRINT CONCAT(@schema, ': congregations missing - skipped.');
    ELSE IF COL_LENGTH(@list, N'last_attending') IS NOT NULL
        PRINT CONCAT(@schema, ': last_attending already there.');
    ELSE
    BEGIN
        SET @sql = N'ALTER TABLE ' + @list + N' ADD last_attending BIT NOT NULL
                     CONSTRAINT DF_' + @schema + N'_congregations_last_attending DEFAULT (0) WITH VALUES;';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': last_attending added.');
    END
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
PRINT '=== details_check.sql complete ===';
GO
