-- =============================================================================
-- checkLegacyColumns.sql   (3.8.2 — legacy seat and crew columns, read-only check)
-- =============================================================================
-- Run before drop_legacy_seat_columns.sql, in both schemas. Changes nothing.
--
-- Since 3.4.0 seats come from crew roles (shift_role_slots, role_id) and since
-- 3.3.0 crews from volunteer_crews. 3.8.2 drops the old columns:
--   shifts                      has_keyman, has_keyman_asst, volunteer_need
--   schedule_assignments        vol_min, volunteer_need, vol_max
--   shift_slot_assignments      slot_type
--   schedule_publish_snapshots  slot_type
--   volunteer_in                crew_lots_garages, crew_signs, crew_security,
--                               crew_dropoff_pickup, crew_mobile_support, crew_desk
--
-- Each check prints PASS, or FAIL / WARN / INFO with a count, followed by up
-- to 25 example rows. A FAIL stops the drop migration; a WARN loses something
-- worth a look; INFO is for the log.
--
--   1. Seats without a role, or with a role that no longer exists (FAIL)
--   2. Publish snapshots without role_id: how many the migration can fill
--      from the shift's crew + tier, and how many it can't (WARN)
--   3. Locations whose old counts have no role seats; shifts with Keyman /
--      Keyman Asst switched on but no lead / assistant seat (WARN, all years)
--   4. shifts.volunteer_need still set (INFO: shown on old shift cards only)
--   5. volunteer_in.crew_* flags with no matching volunteer_crews row (WARN:
--      expected for anyone taken off a crew since 3.3.0)
--   6. Objects that depend on the columns: defaults, checks, indexes, foreign
--      keys, user statistics, views / procedures / functions (INFO: the
--      migration drops the first five; a module listed here must be changed
--      first - the name match is loose, so check each one)
--   7. Legacy columns that are NOT NULL with no default (FAIL: 3.8.2 code stops
--      writing them, so inserts would fail between the deploy and the drop -
--      run the migration's relax step before deploying)
--
-- Local:
--   sqlcmd -S "tcp:localhost,1433" -E -d albanyregional3_local -b -i "scripts\checkLegacyColumns.sql" | Tee-Object logs\check_legacy_columns.log
-- Azure (read-only; Jake runs it):
--   sqlcmd -S albanyregional.database.windows.net -d albanyregional3 --authentication-method ActiveDirectoryAzCli -b -i "scripts\checkLegacyColumns.sql" -o logs\prod_check_legacy_columns.log
-- =============================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

-- Admin session: see every department's rows.
EXEC sp_set_session_context N'scope', N'system';
GO

-- The columns 3.8.2 drops (table, column).
IF OBJECT_ID('tempdb..#legacy') IS NOT NULL DROP TABLE #legacy;
CREATE TABLE #legacy (tbl SYSNAME COLLATE DATABASE_DEFAULT NOT NULL, col SYSNAME COLLATE DATABASE_DEFAULT NOT NULL);
INSERT INTO #legacy (tbl, col) VALUES
    (N'shifts', N'has_keyman'), (N'shifts', N'has_keyman_asst'), (N'shifts', N'volunteer_need'),
    (N'schedule_assignments', N'vol_min'), (N'schedule_assignments', N'volunteer_need'), (N'schedule_assignments', N'vol_max'),
    (N'shift_slot_assignments', N'slot_type'),
    (N'schedule_publish_snapshots', N'slot_type'),
    (N'volunteer_in', N'crew_lots_garages'), (N'volunteer_in', N'crew_signs'), (N'volunteer_in', N'crew_security'),
    (N'volunteer_in', N'crew_dropoff_pickup'), (N'volunteer_in', N'crew_mobile_support'), (N'volunteer_in', N'crew_desk');

-- Old crew flag → department 1 crew key (as volunteer_crews.sql seeded it).
IF OBJECT_ID('tempdb..#crewFlag') IS NOT NULL DROP TABLE #crewFlag;
CREATE TABLE #crewFlag (col SYSNAME COLLATE DATABASE_DEFAULT NOT NULL, dept_key NVARCHAR(50) COLLATE DATABASE_DEFAULT NOT NULL);
INSERT INTO #crewFlag (col, dept_key) VALUES
    (N'crew_lots_garages', N'lots_and_garages'), (N'crew_signs', N'signs'),
    (N'crew_security', N'security'), (N'crew_dropoff_pickup', N'dropoff_pickup'),
    (N'crew_mobile_support', N'mobile_support'), (N'crew_desk', N'desk');

DECLARE @schema SYSNAME, @s NVARCHAR(300), @sql NVARCHAR(MAX), @n INT, @m INT,
        @col SYSNAME, @key NVARCHAR(50), @fails INT = 0, @warns INT = 0;
DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'dbo'), (N'demo')) s(name);
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @s = QUOTENAME(@schema);
    PRINT '';
    PRINT CONCAT('==================== ', @schema, ' ====================');

    IF OBJECT_ID(@s + N'.shift_slot_assignments', N'U') IS NULL
       OR OBJECT_ID(@s + N'.crew_roles', N'U') IS NULL
       OR COL_LENGTH(@s + N'.shift_slot_assignments', N'role_id') IS NULL
    BEGIN
        PRINT CONCAT(@schema, ': no crew roles (run crew_roles.sql first) - skipped.');
        GOTO next_schema;
    END

    -- Which legacy columns are still there.
    SELECT @n = COUNT(*) FROM #legacy l WHERE COL_LENGTH(@s + N'.' + l.tbl, l.col) IS NOT NULL;
    SELECT @m = COUNT(*) FROM #legacy;
    PRINT CONCAT('INFO  ', @n, ' of ', @m, ' legacy column(s) still present');
    IF @n = 0
    BEGIN
        PRINT CONCAT(@schema, ': nothing left to drop - remaining checks skipped.');
        GOTO next_schema;
    END

    -- 1. Seats without a role ---------------------------------------------
    PRINT '-- 1. Seats without a role';
    SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT @n = COUNT(*)
FROM ' + @s + N'.shift_slot_assignments ssa
LEFT JOIN ' + @s + N'.crew_roles r ON r.id = ssa.role_id
WHERE ssa.role_id IS NULL OR r.id IS NULL;';
    EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
    IF @n = 0 PRINT 'PASS  every seat has a role (role_id can become NOT NULL)';
    ELSE
    BEGIN
        PRINT CONCAT('FAIL  ', @n, ' seat(s) with no role, or a role that no longer exists:');
        SET @fails += @n;
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT TOP 25 ssa.id AS seat_id, ssa.role_id, '
            + CASE WHEN COL_LENGTH(@s + N'.shift_slot_assignments', N'slot_type') IS NOT NULL
                   THEN N'ssa.slot_type, ' ELSE N'' END + N'ssa.slot_index,
       cd.convention_date, sh.id AS shift_id, sh.label AS shift, sh.category_id AS crew_id,
       lt.name AS location, v.lastName + N'', '' + v.firstName AS person
FROM ' + @s + N'.shift_slot_assignments ssa
LEFT JOIN ' + @s + N'.crew_roles r ON r.id = ssa.role_id
JOIN ' + @s + N'.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
JOIN ' + @s + N'.shifts sh ON sh.id = sa.shift_id
JOIN ' + @s + N'.sessions se ON se.id = sh.session_id
JOIN ' + @s + N'.convention_days cd ON cd.id = se.convention_day_id
LEFT JOIN ' + @s + N'.locations_tasks lt ON lt.id = sa.location_task_id
LEFT JOIN ' + @s + N'.volunteer_in v ON v.id = ssa.volunteer_id
WHERE ssa.role_id IS NULL OR r.id IS NULL
ORDER BY cd.convention_date, sh.start_time, lt.name;';
        EXEC sp_executesql @sql;
    END

    -- 2. Publish snapshots without role_id --------------------------------
    PRINT '-- 2. Publish snapshots without role_id';
    IF OBJECT_ID(@s + N'.schedule_publish_snapshots', N'U') IS NULL
        PRINT 'INFO  no schedule_publish_snapshots table';
    ELSE IF COL_LENGTH(@s + N'.schedule_publish_snapshots', N'slot_type') IS NULL
        PRINT 'PASS  slot_type already gone';
    ELSE
    BEGIN
        -- Fill rule (same as the migration): the shift's crew role of the
        -- slot_type's tier, first by sort order; else the department-wide one.
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT @n = SUM(CASE WHEN pick.role_id IS NOT NULL THEN 1 ELSE 0 END),
       @m = SUM(CASE WHEN pick.role_id IS NULL     THEN 1 ELSE 0 END)
FROM ' + @s + N'.schedule_publish_snapshots sps
LEFT JOIN ' + @s + N'.shifts sh ON sh.id = sps.shift_id
OUTER APPLY (
    SELECT TOP 1 r.id AS role_id
    FROM ' + @s + N'.crew_roles r
    WHERE r.tier = CASE sps.slot_type WHEN N''keyman''      THEN ''lead''
                                      WHEN N''keyman_asst'' THEN ''assistant''
                                      ELSE ''member'' END
      AND (r.category_id = sh.category_id
           OR (r.category_id IS NULL AND r.department_id = sh.department_id))
    ORDER BY CASE WHEN r.category_id IS NULL THEN 1 ELSE 0 END, r.active DESC, r.sort_order, r.id
) pick
WHERE sps.role_id IS NULL;';
        EXEC sp_executesql @sql, N'@n INT OUTPUT, @m INT OUTPUT', @n = @n OUTPUT, @m = @m OUTPUT;
        SET @n = ISNULL(@n, 0); SET @m = ISNULL(@m, 0);
        IF @n + @m = 0 PRINT 'PASS  every snapshot row has a role_id';
        ELSE
        BEGIN
            PRINT CONCAT('INFO  ', @n, ' snapshot row(s) without role_id the migration will fill from crew + tier');
            IF @m = 0 PRINT 'PASS  all of them can be filled';
            ELSE
            BEGIN
                PRINT CONCAT('WARN  ', @m, ' snapshot row(s) can''t be filled (shift gone or crew-less); after the drop, the next publish counts them as changed:');
                SET @warns += @m;
                SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT TOP 25 sps.publish_id, sps.volunteer_id, sps.shift_id, sps.location_task_id, sps.slot_type,
       sh.label AS shift, sh.category_id AS crew_id
FROM ' + @s + N'.schedule_publish_snapshots sps
LEFT JOIN ' + @s + N'.shifts sh ON sh.id = sps.shift_id
WHERE sps.role_id IS NULL
  AND NOT EXISTS (
      SELECT 1 FROM ' + @s + N'.crew_roles r
      WHERE r.tier = CASE sps.slot_type WHEN N''keyman''      THEN ''lead''
                                        WHEN N''keyman_asst'' THEN ''assistant''
                                        ELSE ''member'' END
        AND (r.category_id = sh.category_id
             OR (r.category_id IS NULL AND r.department_id = sh.department_id)))
ORDER BY sps.publish_id DESC, sps.shift_id;';
                EXEC sp_executesql @sql;
            END
        END
    END

    -- 3. Old counts with no role seats ------------------------------------
    PRINT '-- 3. Old counts and Keyman switches without role seats (all years)';
    IF COL_LENGTH(@s + N'.schedule_assignments', N'vol_max') IS NULL
        PRINT 'PASS  vol_* already gone';
    ELSE
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT @n = COUNT(*)
FROM ' + @s + N'.schedule_assignments sa
JOIN ' + @s + N'.shifts sh ON sh.id = sa.shift_id
WHERE COALESCE(NULLIF(sa.vol_max, 0), NULLIF(sa.volunteer_need, 0), NULLIF(sa.vol_min, 0), 0) > 0
  AND NOT EXISTS (SELECT 1 FROM ' + @s + N'.shift_role_slots rs
                  WHERE rs.schedule_assignment_id = sa.id AND rs.max_count > 0);';
        EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
        IF @n = 0 PRINT 'PASS  every location with old counts has role seats';
        ELSE
        BEGIN
            PRINT CONCAT('WARN  ', @n, ' location(s) with old counts but no role seats (counts are lost on drop):');
            SET @warns += @n;
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT TOP 25 YEAR(cd.convention_date) AS [year], cd.convention_date, sh.id AS shift_id, sh.label AS shift,
       sh.category_id AS crew_id, sh.is_meeting, sa.id AS assignment_id, lt.name AS location,
       sa.vol_min, sa.volunteer_need, sa.vol_max
FROM ' + @s + N'.schedule_assignments sa
JOIN ' + @s + N'.shifts sh ON sh.id = sa.shift_id
JOIN ' + @s + N'.sessions se ON se.id = sh.session_id
JOIN ' + @s + N'.convention_days cd ON cd.id = se.convention_day_id
LEFT JOIN ' + @s + N'.locations_tasks lt ON lt.id = sa.location_task_id
WHERE COALESCE(NULLIF(sa.vol_max, 0), NULLIF(sa.volunteer_need, 0), NULLIF(sa.vol_min, 0), 0) > 0
  AND NOT EXISTS (SELECT 1 FROM ' + @s + N'.shift_role_slots rs
                  WHERE rs.schedule_assignment_id = sa.id AND rs.max_count > 0)
ORDER BY cd.convention_date DESC, sh.start_time, lt.name;';
            EXEC sp_executesql @sql;
        END
    END

    IF COL_LENGTH(@s + N'.shifts', N'has_keyman') IS NULL
        PRINT 'PASS  has_keyman* already gone';
    ELSE
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT @n = COUNT(*)
FROM ' + @s + N'.shifts sh
CROSS APPLY (VALUES (''lead'', sh.has_keyman), (''assistant'', sh.has_keyman_asst)) t(tier, flag)
WHERE t.flag = 1
  AND EXISTS (SELECT 1 FROM ' + @s + N'.schedule_assignments sa WHERE sa.shift_id = sh.id)
  AND NOT EXISTS (SELECT 1
                  FROM ' + @s + N'.schedule_assignments sa
                  JOIN ' + @s + N'.shift_role_slots rs ON rs.schedule_assignment_id = sa.id
                  JOIN ' + @s + N'.crew_roles r ON r.id = rs.role_id
                  WHERE sa.shift_id = sh.id AND r.tier = t.tier AND rs.max_count > 0);';
        EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
        IF @n = 0 PRINT 'PASS  every Keyman / Keyman Asst switch has a matching role seat';
        ELSE
        BEGIN
            PRINT CONCAT('WARN  ', @n, ' switch(es) on with no lead / assistant seat at any location:');
            SET @warns += @n;
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT TOP 25 YEAR(cd.convention_date) AS [year], cd.convention_date, sh.id AS shift_id, sh.label AS shift,
       sh.category_id AS crew_id, t.tier AS missing_tier
FROM ' + @s + N'.shifts sh
JOIN ' + @s + N'.sessions se ON se.id = sh.session_id
JOIN ' + @s + N'.convention_days cd ON cd.id = se.convention_day_id
CROSS APPLY (VALUES (''lead'', sh.has_keyman), (''assistant'', sh.has_keyman_asst)) t(tier, flag)
WHERE t.flag = 1
  AND EXISTS (SELECT 1 FROM ' + @s + N'.schedule_assignments sa WHERE sa.shift_id = sh.id)
  AND NOT EXISTS (SELECT 1
                  FROM ' + @s + N'.schedule_assignments sa
                  JOIN ' + @s + N'.shift_role_slots rs ON rs.schedule_assignment_id = sa.id
                  JOIN ' + @s + N'.crew_roles r ON r.id = rs.role_id
                  WHERE sa.shift_id = sh.id AND r.tier = t.tier AND rs.max_count > 0)
ORDER BY cd.convention_date DESC, sh.start_time, t.tier;';
            EXEC sp_executesql @sql;
        END
    END

    -- 4. shifts.volunteer_need --------------------------------------------
    PRINT '-- 4. shifts.volunteer_need';
    IF COL_LENGTH(@s + N'.shifts', N'volunteer_need') IS NULL
        PRINT 'PASS  already gone';
    ELSE
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT @n = COUNT(*) FROM ' + @s + N'.shifts WHERE volunteer_need IS NOT NULL AND volunteer_need <> 0;';
        EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
        IF @n = 0 PRINT 'PASS  none set';
        ELSE
        BEGIN
            PRINT CONCAT('INFO  ', @n, ' shift(s) still carry a shift-level need (no editor since 3.4.0; by year):');
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT YEAR(cd.convention_date) AS [year], COUNT(*) AS shifts, SUM(sh.volunteer_need) AS total_need
FROM ' + @s + N'.shifts sh
JOIN ' + @s + N'.sessions se ON se.id = sh.session_id
JOIN ' + @s + N'.convention_days cd ON cd.id = se.convention_day_id
WHERE sh.volunteer_need IS NOT NULL AND sh.volunteer_need <> 0
GROUP BY YEAR(cd.convention_date)
ORDER BY [year];';
            EXEC sp_executesql @sql;
        END
    END

    -- 5. Old crew flags vs volunteer_crews --------------------------------
    PRINT '-- 5. volunteer_in.crew_* flags vs volunteer_crews';
    IF OBJECT_ID(@s + N'.volunteer_crews', N'U') IS NULL
    BEGIN
        PRINT 'FAIL  volunteer_crews missing (run volunteer_crews.sql first)';
        SET @fails += 1;
    END
    ELSE
    BEGIN
        SET @m = 0;
        DECLARE flag_cursor CURSOR LOCAL FAST_FORWARD FOR SELECT col, dept_key FROM #crewFlag;
        OPEN flag_cursor;
        FETCH NEXT FROM flag_cursor INTO @col, @key;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            IF COL_LENGTH(@s + N'.volunteer_in', @col) IS NOT NULL
            BEGIN
                SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT @n = COUNT(*)
FROM ' + @s + N'.volunteer_in v
LEFT JOIN ' + @s + N'.scheduler_categories sc ON sc.department_id = 1 AND sc.dept_key = @key
WHERE v.' + QUOTENAME(@col) + N' = 1
  AND (sc.id IS NULL
       OR NOT EXISTS (SELECT 1 FROM ' + @s + N'.volunteer_crews vc
                      WHERE vc.volunteer_id = v.id AND vc.category_id = sc.id));';
                EXEC sp_executesql @sql, N'@n INT OUTPUT, @key NVARCHAR(50)', @n = @n OUTPUT, @key = @key;
                IF @n > 0 PRINT CONCAT('      ', @col, ': ', @n, ' flag(s) set with no matching crew membership');
                SET @m += @n;
            END
            FETCH NEXT FROM flag_cursor INTO @col, @key;
        END
        CLOSE flag_cursor;
        DEALLOCATE flag_cursor;
        IF @m = 0 PRINT 'PASS  every old crew flag has a matching crew membership';
        ELSE
        BEGIN
            PRINT CONCAT('WARN  ', @m, ' old crew flag(s) with no membership (expected for people taken off a crew since 3.3.0)');
            SET @warns += @m;
        END
    END

    -- 6. Dependent objects ------------------------------------------------
    -- Catalog names use the catalog's collation; every name is brought to
    -- the database's before it is compared or listed.
    PRINT '-- 6. Objects that depend on the legacy columns';
    IF OBJECT_ID('tempdb..#dep') IS NOT NULL DROP TABLE #dep;
    CREATE TABLE #dep (kind NVARCHAR(60) COLLATE DATABASE_DEFAULT, tbl SYSNAME COLLATE DATABASE_DEFAULT,
                       col SYSNAME COLLATE DATABASE_DEFAULT, obj NVARCHAR(400) COLLATE DATABASE_DEFAULT);

    INSERT INTO #dep (kind, tbl, col, obj)
    SELECT N'default', l.tbl, l.col, d.name COLLATE DATABASE_DEFAULT
    FROM #legacy l
    JOIN sys.columns c ON c.object_id = OBJECT_ID(@s + N'.' + l.tbl) AND c.name COLLATE DATABASE_DEFAULT = l.col
    JOIN sys.default_constraints d ON d.parent_object_id = c.object_id AND d.parent_column_id = c.column_id;

    INSERT INTO #dep (kind, tbl, col, obj)
    SELECT N'check', l.tbl, l.col, ck.name COLLATE DATABASE_DEFAULT
    FROM #legacy l
    JOIN sys.check_constraints ck ON ck.parent_object_id = OBJECT_ID(@s + N'.' + l.tbl)
    WHERE ck.definition COLLATE DATABASE_DEFAULT LIKE N'%' + l.col + N'%';

    INSERT INTO #dep (kind, tbl, col, obj)
    SELECT CASE WHEN i.is_primary_key = 1 THEN N'primary key'
                WHEN i.is_unique_constraint = 1 THEN N'unique constraint'
                ELSE N'index' END,
           l.tbl, l.col, i.name COLLATE DATABASE_DEFAULT
    FROM #legacy l
    JOIN sys.columns c ON c.object_id = OBJECT_ID(@s + N'.' + l.tbl) AND c.name COLLATE DATABASE_DEFAULT = l.col
    JOIN sys.index_columns ic ON ic.object_id = c.object_id AND ic.column_id = c.column_id
    JOIN sys.indexes i ON i.object_id = ic.object_id AND i.index_id = ic.index_id;

    INSERT INTO #dep (kind, tbl, col, obj)
    SELECT N'filtered index', l.tbl, l.col, i.name COLLATE DATABASE_DEFAULT
    FROM #legacy l
    JOIN sys.indexes i ON i.object_id = OBJECT_ID(@s + N'.' + l.tbl)
    WHERE i.has_filter = 1 AND i.filter_definition COLLATE DATABASE_DEFAULT LIKE N'%' + l.col + N'%';

    INSERT INTO #dep (kind, tbl, col, obj)
    SELECT N'foreign key', l.tbl, l.col, fk.name COLLATE DATABASE_DEFAULT
    FROM #legacy l
    JOIN sys.columns c ON c.object_id = OBJECT_ID(@s + N'.' + l.tbl) AND c.name COLLATE DATABASE_DEFAULT = l.col
    JOIN sys.foreign_key_columns fkc ON fkc.parent_object_id = c.object_id AND fkc.parent_column_id = c.column_id
    JOIN sys.foreign_keys fk ON fk.object_id = fkc.constraint_object_id;

    INSERT INTO #dep (kind, tbl, col, obj)
    SELECT N'statistics', l.tbl, l.col, st.name COLLATE DATABASE_DEFAULT
    FROM #legacy l
    JOIN sys.columns c ON c.object_id = OBJECT_ID(@s + N'.' + l.tbl) AND c.name COLLATE DATABASE_DEFAULT = l.col
    JOIN sys.stats_columns sc ON sc.object_id = c.object_id AND sc.column_id = c.column_id
    JOIN sys.stats st ON st.object_id = sc.object_id AND st.stats_id = sc.stats_id
    WHERE st.user_created = 1;

    INSERT INTO #dep (kind, tbl, col, obj)
    SELECT N'module: ' + o.type_desc COLLATE DATABASE_DEFAULT, l.tbl, l.col,
           OBJECT_SCHEMA_NAME(m.object_id) COLLATE DATABASE_DEFAULT + N'.' + o.name COLLATE DATABASE_DEFAULT
    FROM #legacy l
    JOIN sys.sql_modules m ON m.definition COLLATE DATABASE_DEFAULT LIKE N'%' + l.col + N'%'
    JOIN sys.objects o ON o.object_id = m.object_id
    WHERE OBJECT_SCHEMA_NAME(m.object_id) COLLATE DATABASE_DEFAULT = @schema;

    SELECT @n = COUNT(*) FROM #dep;
    PRINT CONCAT('INFO  ', @n, ' dependent object(s):');
    IF @n > 0 SELECT kind, tbl, col, obj FROM #dep ORDER BY tbl, col, kind, obj;

    -- 7. NOT NULL without a default ----------------------------------------
    PRINT '-- 7. Legacy columns that are NOT NULL with no default';
    SELECT @n = COUNT(*)
    FROM #legacy l
    JOIN sys.columns c ON c.object_id = OBJECT_ID(@s + N'.' + l.tbl) AND c.name COLLATE DATABASE_DEFAULT = l.col
    WHERE c.is_nullable = 0 AND c.default_object_id = 0;
    IF @n = 0 PRINT 'PASS  every legacy column is nullable or has a default (safe to deploy 3.8.2 code first)';
    ELSE
    BEGIN
        PRINT CONCAT('FAIL  ', @n, ' legacy column(s) NOT NULL with no default - inserts from 3.8.2 code would fail until the drop:');
        SET @fails += @n;
        SELECT l.tbl, l.col, TYPE_NAME(c.user_type_id) AS [type], c.max_length
        FROM #legacy l
        JOIN sys.columns c ON c.object_id = OBJECT_ID(@s + N'.' + l.tbl) AND c.name COLLATE DATABASE_DEFAULT = l.col
        WHERE c.is_nullable = 0 AND c.default_object_id = 0
        ORDER BY l.tbl, l.col;
    END

    -- The unique seat key: filtered on role_id today, unfiltered after the drop.
    IF EXISTS (SELECT 1 FROM sys.indexes WHERE name COLLATE DATABASE_DEFAULT = N'uq_ssa_role_slot' AND has_filter = 1
                 AND object_id = OBJECT_ID(@s + N'.shift_slot_assignments'))
        PRINT 'INFO  uq_ssa_role_slot is filtered (WHERE role_id IS NOT NULL) - the migration rebuilds it unfiltered';

next_schema:
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;

PRINT '';
PRINT CONCAT('=== checkLegacyColumns.sql: ', @fails, ' failure(s), ', @warns, ' warning(s) ===');
GO
