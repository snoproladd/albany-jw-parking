-- =============================================================================
-- schedule_neighbour_contacts.sql   (3.11.0 — Neighbouring contacts on
--                                    schedules; TODO #5)
-- =============================================================================
-- 1. Per-crew switch (scheduler_categories):
--      page_neighbour_contacts  BIT NOT NULL DEFAULT 0
--        The dashboard, My Schedule / Volunteer Schedule and the "send my
--        schedule" text or email list, under each shift of this crew, who
--        works with you, before you and after you at the same location.
--        Separate from 3.10.0's sms_neighbour_contacts (texts).
--
-- 2. Per-volunteer privacy setting (volunteer_in, shared by every department):
--      share_phone_with_neighbours  BIT NOT NULL DEFAULT 1
--        "Share my phone number with the volunteers on the shifts next to
--        mine" (My Account). Off: the person's name is shown to their
--        neighbours, not their phone. Lead and assistant seats always show
--        their phone (they are the location's contact). Applies to the
--        schedules and to 3.10.0's "who you relieve / who relieves you" text
--        lines. On for everyone (Jake 12/2: he sends a consent message to new
--        recruits).
--
-- Run locally first, then production (Jake runs Azure) BEFORE deploying
-- 3.11.0 — the 3.11.0 code reads both columns. Safe to re-run.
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
    IF OBJECT_ID(QUOTENAME(@schema) + N'.scheduler_categories', N'U') IS NULL
       OR OBJECT_ID(QUOTENAME(@schema) + N'.volunteer_in', N'U') IS NULL
    BEGIN
        PRINT CONCAT(@schema, ': scheduler_categories or volunteer_in missing - skipped.');
    END
    ELSE
    BEGIN
        -- 1. Crew switch -----------------------------------------------------
        IF COL_LENGTH(QUOTENAME(@schema) + N'.scheduler_categories', N'page_neighbour_contacts') IS NULL
        BEGIN
            SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.scheduler_categories ADD page_neighbour_contacts BIT NOT NULL '
                     + N'CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_sc_page_neighbour_contacts') + N' DEFAULT (0);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': scheduler_categories.page_neighbour_contacts added (off).');
        END
        ELSE PRINT CONCAT(@schema, ': scheduler_categories.page_neighbour_contacts already there.');

        -- 2. Volunteer setting -------------------------------------------------
        IF COL_LENGTH(QUOTENAME(@schema) + N'.volunteer_in', N'share_phone_with_neighbours') IS NULL
        BEGIN
            SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.volunteer_in ADD share_phone_with_neighbours BIT NOT NULL '
                     + N'CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_vi_share_phone_neighbours') + N' DEFAULT (1);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': volunteer_in.share_phone_with_neighbours added (on).');
        END
        ELSE PRINT CONCAT(@schema, ': volunteer_in.share_phone_with_neighbours already there.');

        -- 3. Counts to check (separate batch: the new columns must exist) -------
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT ''' + @schema + N''' AS [schema],
       (SELECT COUNT(*) FROM ' + QUOTENAME(@schema) + N'.scheduler_categories WHERE page_neighbour_contacts = 1) AS crews_with_page_contacts,
       (SELECT COUNT(*) FROM ' + QUOTENAME(@schema) + N'.volunteer_in WHERE share_phone_with_neighbours = 1) AS volunteers_sharing,
       (SELECT COUNT(*) FROM ' + QUOTENAME(@schema) + N'.volunteer_in) AS volunteers;';
        EXEC sp_executesql @sql;
    END
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== schedule_neighbour_contacts.sql complete ===';
GO
