-- =============================================================================
-- google_accounts.sql   (3.25.0 - Sign in with Google)
-- =============================================================================
-- volunteer_google_accounts: the Google account each person signs in with.
--
--   volunteer_id   one Google account per person (primary key)
--   google_sub     Google's permanent account ID; one person per Google
--                  account (unique). People are matched by this, never by email.
--   google_email   the Google address, only to show it on My Account. It may
--                  differ from volunteer_in.email.
--
-- In both schemas, so the two stay alike (the demo site doesn't offer Google).
-- Not a department table: signing in looks across departments, so it isn't
-- under rls_department. Rows go away with their volunteer (ON DELETE CASCADE).
--
-- Run BEFORE deploying 3.25.0 (local first, then the server; back up first).
-- Only adds; safe to re-run.
-- =============================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

DECLARE @schema SYSNAME, @sql NVARCHAR(MAX);
DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'dbo'), (N'demo')) s(name);
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    IF OBJECT_ID(QUOTENAME(@schema) + N'.volunteer_in', N'U') IS NULL
        PRINT CONCAT(@schema, ': volunteer_in missing - skipped.');
    ELSE IF OBJECT_ID(QUOTENAME(@schema) + N'.volunteer_google_accounts', N'U') IS NOT NULL
        PRINT CONCAT(@schema, ': volunteer_google_accounts already exists.');
    ELSE
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
CREATE TABLE ' + QUOTENAME(@schema) + N'.volunteer_google_accounts (
    volunteer_id   INT NOT NULL,
    google_sub     VARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL,
    google_email   NVARCHAR(255) NULL,
    connected_at   DATETIME2(0) NOT NULL
        CONSTRAINT DF_' + @schema + N'_vga_connected_at DEFAULT (SYSUTCDATETIME()),
    last_used_at   DATETIME2(0) NULL,
    CONSTRAINT PK_' + @schema + N'_volunteer_google_accounts PRIMARY KEY (volunteer_id),
    CONSTRAINT UQ_' + @schema + N'_vga_google_sub UNIQUE (google_sub),
    CONSTRAINT FK_' + @schema + N'_vga_volunteer FOREIGN KEY (volunteer_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.volunteer_in (id) ON DELETE CASCADE
);';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': volunteer_google_accounts created.');
    END
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== google_accounts.sql complete ===';
GO
