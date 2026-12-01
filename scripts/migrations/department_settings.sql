-- =============================================================================
-- department_settings.sql   (3.8.0 — Department Settings)
-- =============================================================================
-- Grants the new permission department.manage ("Manage department
-- settings": the department's name, description and icon) to everyone who
-- can manage crews today, so nobody loses the department icon they could
-- set in 3.7.0:
--
--   position_permissions   every position holding eventTypes.manage also
--                          gets department.manage
--   member_permissions     every individual eventTypes.manage grant gets a
--                          department.manage grant with the same expiry
--
-- departments.name / description already exist (the page saves up to 255
-- characters of description: the column is widened to NVARCHAR(255) if it
-- is shorter) and departments.icon comes from crew_icons.sql (3.7.0).
--
-- Run locally first, then production (Jake runs Azure) BEFORE deploying
-- 3.8.0, after crew_icons.sql. Safe to re-run (only adds missing grants).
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
    IF OBJECT_ID(QUOTENAME(@schema) + N'.position_permissions', N'U') IS NULL
    BEGIN
        PRINT CONCAT(@schema, ': position_permissions missing - skipped.');
    END
    ELSE
    BEGIN
        -- 0. departments.description holds 255 characters -------------------
        IF COL_LENGTH(QUOTENAME(@schema) + N'.departments', N'description') IS NOT NULL
           AND COL_LENGTH(QUOTENAME(@schema) + N'.departments', N'description') <> -1
           AND COL_LENGTH(QUOTENAME(@schema) + N'.departments', N'description') < 510
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) +
                N'ALTER TABLE ' + QUOTENAME(@schema) + N'.departments ALTER COLUMN description NVARCHAR(255) NULL;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': departments.description widened to NVARCHAR(255).');
        END
        ELSE
            PRINT CONCAT(@schema, ': departments.description already holds 255 characters.');

        -- 1. Positions -------------------------------------------------------
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
INSERT INTO ' + QUOTENAME(@schema) + N'.position_permissions (position_id, department_id, permission_key)
SELECT pp.position_id, pp.department_id, N''department.manage''
FROM   ' + QUOTENAME(@schema) + N'.position_permissions pp
WHERE  pp.permission_key = N''eventTypes.manage''
  AND  NOT EXISTS (SELECT 1 FROM ' + QUOTENAME(@schema) + N'.position_permissions x
                   WHERE x.position_id = pp.position_id AND x.permission_key = N''department.manage'');
PRINT CONCAT(''' + @schema + N': positions given department.manage: '', @@ROWCOUNT);';
        EXEC sp_executesql @sql;

        -- 2. Individual grants -----------------------------------------------
        IF OBJECT_ID(QUOTENAME(@schema) + N'.member_permissions', N'U') IS NOT NULL
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
INSERT INTO ' + QUOTENAME(@schema) + N'.member_permissions
       (volunteer_id, department_id, permission_key, granted_by_id, granted_by, expires_at, note)
SELECT mp.volunteer_id, mp.department_id, N''department.manage'', mp.granted_by_id, mp.granted_by,
       mp.expires_at, N''3.8.0: copied from eventTypes.manage''
FROM   ' + QUOTENAME(@schema) + N'.member_permissions mp
WHERE  mp.permission_key = N''eventTypes.manage''
  AND  NOT EXISTS (SELECT 1 FROM ' + QUOTENAME(@schema) + N'.member_permissions x
                   WHERE x.volunteer_id = mp.volunteer_id AND x.department_id = mp.department_id
                     AND x.permission_key = N''department.manage'');
PRINT CONCAT(''' + @schema + N': individual department.manage grants added: '', @@ROWCOUNT);';
            EXEC sp_executesql @sql;
        END

        -- 3. Who holds it now ---------------------------------------------------
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT ''' + @schema + N''' AS [schema], d.name AS department, p.name AS position
FROM   ' + QUOTENAME(@schema) + N'.position_permissions pp
JOIN   ' + QUOTENAME(@schema) + N'.positions p   ON p.id = pp.position_id
JOIN   ' + QUOTENAME(@schema) + N'.departments d ON d.id = pp.department_id
WHERE  pp.permission_key = N''department.manage''
ORDER  BY d.id, p.sort_order, p.name;';
        EXEC sp_executesql @sql;
    END
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== department_settings.sql complete ===';
GO
