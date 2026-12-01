-- =============================================================================
-- checkCrewRoles.sql   (3.4.0 — Crew Roles, read-only check)
-- =============================================================================
-- Checks what crew_roles.sql set up, in both schemas. Changes nothing.
--
-- Each check prints PASS, or FAIL / WARN with a count, followed by up to 25
-- example rows. A FAIL means the Scheduler would draw or save something
-- different from 3.3; a WARN is worth a look but can be right.
--
--   1. Tables, columns, unique key, row-level security
--   2. Every crew has an active lead, assistant and member role (exactly one
--      default each; more are listed as WARN)
--   3. Role rows match the pre-3.4.0 numbers: lead / assistant 1 when the
--      shift has Keyman / Keyman Asst, member = Min / Target / seats less
--      the leaders
--   4. Seat totals per day: pre-3.4.0 grid vs role Max
--   5. Seats: on a crew shift with no role; role the location doesn't have;
--      index past the role's Max; slot_type out of step with the role's tier
--   6. People sitting in a role whose requirement they don't meet (WARN —
--      e.g. a Keyman without shifts.lead placed before 3.4.0)
--   7. Crew-less shifts that have seats (left alone by 3.4.0; WARN)
--
-- Local:
--   sqlcmd -S "tcp:localhost,1433" -E -d albanyregional3_local -b -i "scripts\checkCrewRoles.sql" | Tee-Object logs\check_crew_roles.log
-- Azure (read-only, safe for Claude to suggest; Jake runs it):
--   sqlcmd -S albanyregional.database.windows.net -d albanyregional3 --authentication-method ActiveDirectoryAzCli -b -i "scripts\checkCrewRoles.sql" -o logs\prod_check_crew_roles.log
-- =============================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

-- Admin session: see every department's rows.
EXEC sp_set_session_context N'scope', N'system';
GO

DECLARE @schema SYSNAME, @s NVARCHAR(300), @sql NVARCHAR(MAX), @n INT, @fails INT = 0, @warns INT = 0;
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
    BEGIN
        PRINT CONCAT(@schema, ': no shift_slot_assignments - skipped.');
        GOTO next_schema;
    END

    -- 1. Structure ---------------------------------------------------------
    PRINT '-- 1. Structure';
    SET @n = 0;
    IF OBJECT_ID(@s + N'.crew_roles', N'U') IS NULL          BEGIN PRINT 'FAIL  crew_roles missing';          SET @n += 1; END
    IF OBJECT_ID(@s + N'.crew_role_overrides', N'U') IS NULL BEGIN PRINT 'FAIL  crew_role_overrides missing'; SET @n += 1; END
    IF OBJECT_ID(@s + N'.shift_role_slots', N'U') IS NULL    BEGIN PRINT 'FAIL  shift_role_slots missing';    SET @n += 1; END
    IF COL_LENGTH(@s + N'.shift_slot_assignments', N'role_id') IS NULL BEGIN PRINT 'FAIL  shift_slot_assignments.role_id missing'; SET @n += 1; END
    IF COL_LENGTH(@s + N'.shift_slot_assignments', N'duty') IS NULL    BEGIN PRINT 'FAIL  shift_slot_assignments.duty missing';    SET @n += 1; END
    IF OBJECT_ID(@s + N'.schedule_publish_snapshots', N'U') IS NOT NULL
       AND COL_LENGTH(@s + N'.schedule_publish_snapshots', N'role_id') IS NULL
                                                             BEGIN PRINT 'FAIL  schedule_publish_snapshots.role_id missing'; SET @n += 1; END
    IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'uq_ssa_slot'
                 AND object_id = OBJECT_ID(@s + N'.shift_slot_assignments'))
                                                             BEGIN PRINT 'FAIL  old unique key uq_ssa_slot still there'; SET @n += 1; END
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'uq_ssa_role_slot' AND is_unique = 1
                     AND has_filter = 1
                     AND object_id = OBJECT_ID(@s + N'.shift_slot_assignments'))
                                                             BEGIN PRINT 'FAIL  uq_ssa_role_slot missing (or not unique / filtered)'; SET @n += 1; END
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'uq_ssa_assignment_volunteer'
                     AND object_id = OBJECT_ID(@s + N'.shift_slot_assignments'))
                                                             BEGIN PRINT 'WARN  uq_ssa_assignment_volunteer missing'; SET @warns += 1; END
    IF OBJECT_ID(@s + N'.rls_department', N'SP') IS NOT NULL
    BEGIN
        SELECT @n += COUNT(*)
        FROM (VALUES (N'crew_roles'), (N'crew_role_overrides'), (N'shift_role_slots')) t(name)
        WHERE OBJECT_ID(@s + N'.' + t.name, N'U') IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM sys.security_predicates sp
                          WHERE sp.object_id = OBJECT_ID(@s + N'.rls_department')
                            AND sp.target_object_id = OBJECT_ID(@s + N'.' + t.name)
                            AND sp.predicate_type = 0);
        IF EXISTS (SELECT 1
                   FROM (VALUES (N'crew_roles'), (N'crew_role_overrides'), (N'shift_role_slots')) t(name)
                   WHERE OBJECT_ID(@s + N'.' + t.name, N'U') IS NOT NULL
                     AND NOT EXISTS (SELECT 1 FROM sys.security_predicates sp
                                     WHERE sp.object_id = OBJECT_ID(@s + N'.rls_department')
                                       AND sp.target_object_id = OBJECT_ID(@s + N'.' + t.name)
                                       AND sp.predicate_type = 0))
            PRINT 'FAIL  a new table is missing its rls_department filter predicate';
    END
    IF @n = 0 PRINT 'PASS  tables, columns, unique keys, row-level security';
    SET @fails += @n;

    IF OBJECT_ID(@s + N'.crew_roles', N'U') IS NULL OR OBJECT_ID(@s + N'.shift_role_slots', N'U') IS NULL
       OR COL_LENGTH(@s + N'.shift_slot_assignments', N'role_id') IS NULL
    BEGIN
        PRINT CONCAT(@schema, ': run crew_roles.sql first - remaining checks skipped.');
        GOTO next_schema;
    END

    -- 2. Roles per crew ----------------------------------------------------
    PRINT '-- 2. Roles per crew';
    SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT @n = COUNT(*)
FROM ' + @s + N'.scheduler_categories sc
CROSS APPLY (VALUES (''lead''), (''assistant''), (''member'')) t(tier)
WHERE sc.active = 1
  AND NOT EXISTS (SELECT 1 FROM ' + @s + N'.crew_roles r
                  WHERE r.category_id = sc.id AND r.tier = t.tier AND r.active = 1);';
    EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
    IF @n = 0 PRINT 'PASS  every active crew has an active lead, assistant and member role';
    ELSE
    BEGIN
        PRINT CONCAT('FAIL  ', @n, ' missing crew role(s):');
        SET @fails += @n;
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT TOP 25 sc.department_id, sc.id AS crew_id, sc.name AS crew, t.tier AS missing_tier
FROM ' + @s + N'.scheduler_categories sc
CROSS APPLY (VALUES (''lead''), (''assistant''), (''member'')) t(tier)
WHERE sc.active = 1
  AND NOT EXISTS (SELECT 1 FROM ' + @s + N'.crew_roles r
                  WHERE r.category_id = sc.id AND r.tier = t.tier AND r.active = 1)
ORDER BY sc.sort_order, sc.name, t.tier;';
        EXEC sp_executesql @sql;
    END

    SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT @n = COUNT(*) FROM (
    SELECT r.category_id, r.tier
    FROM ' + @s + N'.crew_roles r
    WHERE r.active = 1 AND r.category_id IS NOT NULL
    GROUP BY r.category_id, r.tier HAVING COUNT(*) > 1) x;';
    EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
    IF @n > 0
    BEGIN
        PRINT CONCAT('WARN  ', @n, ' crew tier(s) with more than one active role (the first by order is the default):');
        SET @warns += @n;
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT TOP 25 sc.name AS crew, r.tier, r.id AS role_id, r.name, r.short_label, r.sort_order
FROM ' + @s + N'.crew_roles r
JOIN ' + @s + N'.scheduler_categories sc ON sc.id = r.category_id
WHERE r.active = 1
  AND EXISTS (SELECT 1 FROM ' + @s + N'.crew_roles r2
              WHERE r2.category_id = r.category_id AND r2.tier = r.tier AND r2.active = 1 AND r2.id <> r.id)
ORDER BY sc.name, r.tier, r.sort_order, r.id;';
        EXEC sp_executesql @sql;
    END

    SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT @n = COUNT(*) FROM ' + @s + N'.crew_roles r
LEFT JOIN ' + @s + N'.scheduler_categories sc ON sc.id = r.category_id
WHERE r.category_id IS NOT NULL AND sc.department_id <> r.department_id;';
    EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
    IF @n > 0 BEGIN PRINT CONCAT('FAIL  ', @n, ' crew role(s) in a different department from their crew'); SET @fails += @n; END

    -- Roles as seeded, for the log.
    SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT sc.department_id, sc.name AS crew, r.id AS role_id, r.tier, r.name, r.short_label,
       COALESCE(r.required_permission, N''position '' + CAST(r.required_position_id AS NVARCHAR(12)), N''-'') AS requirement,
       r.default_count, r.sort_order, r.active
FROM ' + @s + N'.crew_roles r
LEFT JOIN ' + @s + N'.scheduler_categories sc ON sc.id = r.category_id
ORDER BY sc.department_id, sc.sort_order, sc.name,
         CASE r.tier WHEN ''lead'' THEN 0 WHEN ''assistant'' THEN 1 ELSE 2 END, r.sort_order;';
    EXEC sp_executesql @sql;

    -- 3. Role rows vs pre-3.4.0 numbers -----------------------------------
    PRINT '-- 3. Role rows vs Keyman switches and Min / Target / Max';
    SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
IF OBJECT_ID(''tempdb..#want'') IS NOT NULL DROP TABLE #want;
SELECT sa.id AS sa_id, sh.id AS shift_id, x.tier, x.mn, x.tg, x.mx
INTO   #want
FROM   ' + @s + N'.schedule_assignments sa
JOIN   ' + @s + N'.shifts sh ON sh.id = sa.shift_id
CROSS APPLY (SELECT ISNULL(CAST(sh.has_keyman AS INT), 0)      AS km,
                    ISNULL(CAST(sh.has_keyman_asst AS INT), 0) AS ka) k
CROSS APPLY (SELECT ISNULL(sa.vol_min, 0) - k.km - k.ka                             AS mn_raw,
                    ISNULL(sa.volunteer_need, 0) - k.km - k.ka                      AS tg_raw,
                    COALESCE(NULLIF(sa.vol_max, 0), sa.volunteer_need, 0) - k.km - k.ka AS mx_raw) m
CROSS APPLY (VALUES
    (''lead'',      k.km, k.km, k.km),
    (''assistant'', k.ka, k.ka, k.ka),
    (''member'',
     CASE WHEN m.mn_raw < 0 THEN 0 ELSE m.mn_raw END,
     CASE WHEN m.tg_raw < 0 THEN 0 ELSE m.tg_raw END,
     CASE WHEN m.mx_raw < 0 THEN 0 ELSE m.mx_raw END)) x(tier, mn, tg, mx)
WHERE  sh.category_id IS NOT NULL;

IF OBJECT_ID(''tempdb..#have'') IS NOT NULL DROP TABLE #have;
SELECT rs.schedule_assignment_id AS sa_id, r.tier,
       SUM(rs.min_count) AS mn, SUM(rs.target_count) AS tg, SUM(rs.max_count) AS mx
INTO   #have
FROM   ' + @s + N'.shift_role_slots rs
JOIN   ' + @s + N'.crew_roles r ON r.id = rs.role_id
GROUP  BY rs.schedule_assignment_id, r.tier;

SELECT @n = COUNT(*)
FROM   #want w
LEFT JOIN #have h ON h.sa_id = w.sa_id AND h.tier = w.tier
WHERE  ISNULL(h.mn, 0) <> w.mn OR ISNULL(h.tg, 0) <> w.tg OR ISNULL(h.mx, 0) <> w.mx;

IF @n > 0
    SELECT TOP 25 cd.label AS day, sh.label AS shift, lt.name AS location, w.tier,
           CONCAT(w.mn, ''/'', w.tg, ''/'', w.mx) AS expected_min_target_max,
           CONCAT(ISNULL(h.mn, 0), ''/'', ISNULL(h.tg, 0), ''/'', ISNULL(h.mx, 0)) AS role_rows,
           w.sa_id
    FROM   #want w
    LEFT JOIN #have h ON h.sa_id = w.sa_id AND h.tier = w.tier
    JOIN   ' + @s + N'.shifts sh ON sh.id = w.shift_id
    JOIN   ' + @s + N'.sessions se ON se.id = sh.session_id
    JOIN   ' + @s + N'.convention_days cd ON cd.id = se.convention_day_id
    JOIN   ' + @s + N'.schedule_assignments sa ON sa.id = w.sa_id
    LEFT JOIN ' + @s + N'.locations_tasks lt ON lt.id = sa.location_task_id
    WHERE  ISNULL(h.mn, 0) <> w.mn OR ISNULL(h.tg, 0) <> w.tg OR ISNULL(h.mx, 0) <> w.mx
    ORDER  BY cd.convention_date, sh.start_time, lt.name, w.tier;';
    EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
    IF @n = 0 PRINT 'PASS  every crew location''s role rows match its Keyman switches and numbers';
    ELSE BEGIN PRINT CONCAT('FAIL  ', @n, ' location tier(s) differ (rows above)'); SET @fails += @n; END

    SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT @n = COUNT(*)
FROM ' + @s + N'.shift_role_slots rs
JOIN ' + @s + N'.crew_roles r ON r.id = rs.role_id
JOIN ' + @s + N'.schedule_assignments sa ON sa.id = rs.schedule_assignment_id
JOIN ' + @s + N'.shifts sh ON sh.id = sa.shift_id
WHERE (r.category_id IS NOT NULL AND (sh.category_id IS NULL OR r.category_id <> sh.category_id))
   OR rs.department_id <> sa.department_id
   OR r.department_id <> sa.department_id;';
    EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
    IF @n = 0 PRINT 'PASS  role rows use the shift''s own crew and department';
    ELSE BEGIN PRINT CONCAT('FAIL  ', @n, ' role row(s) of another crew or department'); SET @fails += @n; END

    -- 4. Seat totals per day -----------------------------------------------
    PRINT '-- 4. Seat totals per day (pre-3.4.0 grid vs role Max)';
    SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT cd.label AS day,
       SUM(k.km + k.ka + CASE WHEN m.mx_raw < 0 THEN 0 ELSE m.mx_raw END) AS old_grid_seats,
       SUM(ISNULL(h.seats, 0))                                           AS role_seats,
       CASE WHEN SUM(k.km + k.ka + CASE WHEN m.mx_raw < 0 THEN 0 ELSE m.mx_raw END)
                 = SUM(ISNULL(h.seats, 0)) THEN ''same'' ELSE ''DIFFERENT'' END AS result
FROM ' + @s + N'.schedule_assignments sa
JOIN ' + @s + N'.shifts sh ON sh.id = sa.shift_id
JOIN ' + @s + N'.sessions se ON se.id = sh.session_id
JOIN ' + @s + N'.convention_days cd ON cd.id = se.convention_day_id
CROSS APPLY (SELECT ISNULL(CAST(sh.has_keyman AS INT), 0) AS km,
                    ISNULL(CAST(sh.has_keyman_asst AS INT), 0) AS ka) k
CROSS APPLY (SELECT COALESCE(NULLIF(sa.vol_max, 0), sa.volunteer_need, 0) - k.km - k.ka AS mx_raw) m
OUTER APPLY (SELECT SUM(rs.max_count) AS seats FROM ' + @s + N'.shift_role_slots rs
             WHERE rs.schedule_assignment_id = sa.id) h
WHERE sh.category_id IS NOT NULL
GROUP BY cd.label, cd.convention_date
ORDER BY cd.convention_date;';
    EXEC sp_executesql @sql;

    -- 5. Seats ---------------------------------------------------------------
    PRINT '-- 5. Seats';
    SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
IF OBJECT_ID(''tempdb..#bad'') IS NOT NULL DROP TABLE #bad;
SELECT ssa.id, ssa.schedule_assignment_id, ssa.volunteer_id, ssa.slot_type, ssa.slot_index,
       ssa.role_id, r.tier, rs.max_count,
       CASE
           WHEN ssa.role_id IS NULL                                  THEN ''no role''
           WHEN rs.role_id IS NULL                                   THEN ''role not on this location''
           WHEN ssa.slot_index < 0 OR ssa.slot_index >= rs.max_count THEN ''index past the role''''s Max''
           WHEN ssa.slot_type <> CASE r.tier WHEN ''lead'' THEN N''keyman''
                                             WHEN ''assistant'' THEN N''keyman_asst''
                                             ELSE N''volunteer'' END THEN ''slot_type out of step''
       END AS problem
INTO   #bad
FROM   ' + @s + N'.shift_slot_assignments ssa
JOIN   ' + @s + N'.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
JOIN   ' + @s + N'.shifts sh ON sh.id = sa.shift_id
LEFT JOIN ' + @s + N'.crew_roles r ON r.id = ssa.role_id
LEFT JOIN ' + @s + N'.shift_role_slots rs
       ON rs.schedule_assignment_id = ssa.schedule_assignment_id AND rs.role_id = ssa.role_id
WHERE  sh.category_id IS NOT NULL;
DELETE FROM #bad WHERE problem IS NULL;
SELECT @n = COUNT(*) FROM #bad;

IF @n > 0
BEGIN
    SELECT problem, COUNT(*) AS seats FROM #bad GROUP BY problem ORDER BY problem;
    SELECT TOP 25 b.problem, cd.label AS day, sh.label AS shift, lt.name AS location,
           CONCAT(v.lastName, N'', '', v.firstName) AS volunteer,
           b.slot_type, b.slot_index, b.role_id, b.tier, b.max_count, b.id AS seat_id
    FROM   #bad b
    JOIN   ' + @s + N'.schedule_assignments sa ON sa.id = b.schedule_assignment_id
    JOIN   ' + @s + N'.shifts sh ON sh.id = sa.shift_id
    JOIN   ' + @s + N'.sessions se ON se.id = sh.session_id
    JOIN   ' + @s + N'.convention_days cd ON cd.id = se.convention_day_id
    LEFT JOIN ' + @s + N'.locations_tasks lt ON lt.id = sa.location_task_id
    LEFT JOIN ' + @s + N'.volunteer_in v ON v.id = b.volunteer_id
    ORDER  BY b.problem, cd.convention_date, sh.start_time, lt.name;
END';
    EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
    IF @n = 0 PRINT 'PASS  every seat on a crew shift has a role the location draws, inside its Max';
    ELSE BEGIN PRINT CONCAT('FAIL  ', @n, ' seat(s) with a problem (rows above)'); SET @fails += @n; END

    SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT @n = COUNT(*) FROM (
    SELECT schedule_assignment_id, role_id, slot_index
    FROM ' + @s + N'.shift_slot_assignments
    WHERE role_id IS NOT NULL
    GROUP BY schedule_assignment_id, role_id, slot_index HAVING COUNT(*) > 1) x;';
    EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
    IF @n = 0 PRINT 'PASS  no two people share a seat';
    ELSE BEGIN PRINT CONCAT('FAIL  ', @n, ' seat(s) held by more than one person'); SET @fails += @n; END

    -- 6. Requirements --------------------------------------------------------
    PRINT '-- 6. People in a role whose requirement they don''t meet';
    SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
IF OBJECT_ID(''tempdb..#unq'') IS NOT NULL DROP TABLE #unq;
SELECT ssa.id, ssa.schedule_assignment_id, ssa.volunteer_id, r.name AS role,
       ISNULL(r.required_permission, p.name) AS needs
INTO   #unq
FROM   ' + @s + N'.shift_slot_assignments ssa
JOIN   ' + @s + N'.crew_roles r ON r.id = ssa.role_id
LEFT JOIN ' + @s + N'.positions p ON p.id = r.required_position_id
WHERE  (r.required_permission IS NOT NULL
        AND NOT EXISTS (SELECT 1
                        FROM ' + @s + N'.member_positions mp
                        JOIN ' + @s + N'.positions px ON px.id = mp.position_id AND px.active = 1
                        JOIN ' + @s + N'.position_permissions pp ON pp.position_id = px.id
                        WHERE mp.volunteer_id = ssa.volunteer_id AND mp.department_id = ssa.department_id
                          AND pp.permission_key = r.required_permission)
        AND NOT EXISTS (SELECT 1
                        FROM ' + @s + N'.member_permissions g
                        WHERE g.volunteer_id = ssa.volunteer_id AND g.department_id = ssa.department_id
                          AND g.permission_key = r.required_permission
                          AND (g.expires_at IS NULL OR g.expires_at > SYSUTCDATETIME())))
   OR  (r.required_position_id IS NOT NULL
        AND NOT EXISTS (SELECT 1
                        FROM ' + @s + N'.member_positions mp
                        JOIN ' + @s + N'.positions px ON px.id = mp.position_id AND px.active = 1
                        WHERE mp.volunteer_id = ssa.volunteer_id
                          AND mp.position_id = r.required_position_id));
SELECT @n = COUNT(*) FROM #unq;

IF @n > 0
    SELECT TOP 25 cd.label AS day, sh.label AS shift, lt.name AS location,
           CONCAT(v.lastName, N'', '', v.firstName) AS volunteer, u.role, u.needs, u.id AS seat_id
    FROM   #unq u
    JOIN   ' + @s + N'.schedule_assignments sa ON sa.id = u.schedule_assignment_id
    JOIN   ' + @s + N'.shifts sh ON sh.id = sa.shift_id
    JOIN   ' + @s + N'.sessions se ON se.id = sh.session_id
    JOIN   ' + @s + N'.convention_days cd ON cd.id = se.convention_day_id
    LEFT JOIN ' + @s + N'.locations_tasks lt ON lt.id = sa.location_task_id
    LEFT JOIN ' + @s + N'.volunteer_in v ON v.id = u.volunteer_id
    ORDER  BY cd.convention_date, sh.start_time, lt.name;';
    EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
    IF @n = 0 PRINT 'PASS  everyone placed meets their role''s requirement';
    ELSE BEGIN PRINT CONCAT('WARN  ', @n, ' placed person(s) don''t meet their role''s requirement (rows above; analysis will flag these)'); SET @warns += @n; END

    -- 7. Crew-less shifts with seats ---------------------------------------
    PRINT '-- 7. Seats on shifts with no crew';
    SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT @n = COUNT(*)
FROM ' + @s + N'.shift_slot_assignments ssa
JOIN ' + @s + N'.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
JOIN ' + @s + N'.shifts sh ON sh.id = sa.shift_id
WHERE sh.category_id IS NULL;';
    EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
    IF @n = 0 PRINT 'PASS  none';
    ELSE BEGIN PRINT CONCAT('WARN  ', @n, ' seat(s) on crew-less shifts (not shown in the Scheduler; left alone)'); SET @warns += @n; END

next_schema:
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;

PRINT '';
PRINT CONCAT('=== checkCrewRoles.sql: ', @fails, ' failure(s), ', @warns, ' warning(s) ===');
GO
