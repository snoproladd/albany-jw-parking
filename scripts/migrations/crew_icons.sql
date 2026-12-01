-- =============================================================================
-- crew_icons.sql   (3.7.0 — Crew and department icons, TODO #24)
-- =============================================================================
-- Adds an icon to every crew and every department:
--
--   scheduler_categories.icon   NVARCHAR(60) NULL   a Font Awesome solid icon
--   departments.icon            NVARCHAR(60) NULL   name, e.g. 'fa-sign-hanging'
--
-- Stored as the icon's class name only (the app adds 'fa-solid'). NULL means
-- no icon: crews show their name alone, a department shows the site's car.
--
-- Defaults (only where icon is still NULL, so a re-run keeps your choices):
--   department 1 (Parking)   fa-car-side
--   lots_and_garages         fa-square-parking
--   signs                    fa-sign-hanging
--   security                 fa-shield-halved
--   dropoff_pickup           fa-person-walking-luggage
--   mobile_support           fa-van-shuttle
--   desk                     fa-circle-info
--   count                    fa-calculator
--   support                  fa-hands-helping
-- Both schemas (dbo and demo) get the same defaults.
--
-- Run locally first, then production (Jake runs Azure) BEFORE deploying
-- 3.7.0 — the 3.7.0 code reads both columns. Safe to re-run.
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
       OR OBJECT_ID(QUOTENAME(@schema) + N'.departments', N'U') IS NULL
    BEGIN
        PRINT CONCAT(@schema, ': scheduler_categories or departments missing - skipped.');
    END
    ELSE
    BEGIN
        -- 1. Columns ---------------------------------------------------------
        IF COL_LENGTH(QUOTENAME(@schema) + N'.scheduler_categories', N'icon') IS NULL
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) +
                N'ALTER TABLE ' + QUOTENAME(@schema) + N'.scheduler_categories ADD icon NVARCHAR(60) NULL;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': scheduler_categories.icon added.');
        END
        ELSE
            PRINT CONCAT(@schema, ': scheduler_categories.icon already there.');

        IF COL_LENGTH(QUOTENAME(@schema) + N'.departments', N'icon') IS NULL
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) +
                N'ALTER TABLE ' + QUOTENAME(@schema) + N'.departments ADD icon NVARCHAR(60) NULL;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': departments.icon added.');
        END
        ELSE
            PRINT CONCAT(@schema, ': departments.icon already there.');

        -- 2. Defaults (separate batch: the new columns must exist at compile) --
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
UPDATE sc
SET    sc.icon = v.icon
FROM   ' + QUOTENAME(@schema) + N'.scheduler_categories sc
JOIN   (VALUES (N''lots_and_garages'', N''fa-square-parking''),
               (N''signs'',            N''fa-sign-hanging''),
               (N''security'',         N''fa-shield-halved''),
               (N''dropoff_pickup'',   N''fa-person-walking-luggage''),
               (N''mobile_support'',   N''fa-van-shuttle''),
               (N''desk'',             N''fa-circle-info''),
               (N''count'',            N''fa-calculator''),
               (N''support'',          N''fa-hands-helping''))
       AS v(dept_key, icon) ON v.dept_key = sc.dept_key
WHERE  sc.icon IS NULL;
PRINT CONCAT(''' + @schema + N': crew icons set: '', @@ROWCOUNT);

UPDATE ' + QUOTENAME(@schema) + N'.departments
SET    icon = N''fa-car-side''
WHERE  id = 1 AND icon IS NULL;
PRINT CONCAT(''' + @schema + N': department icons set: '', @@ROWCOUNT);

-- 3. Counts to check
SELECT ''' + @schema + N''' AS [schema], d.name AS department, d.icon AS department_icon,
       sc.name AS crew, sc.dept_key, sc.icon AS crew_icon
FROM   ' + QUOTENAME(@schema) + N'.departments d
LEFT JOIN ' + QUOTENAME(@schema) + N'.scheduler_categories sc ON sc.department_id = d.id
ORDER  BY d.id, sc.sort_order, sc.name;';
        EXEC sp_executesql @sql;
    END
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== crew_icons.sql complete ===';
GO
