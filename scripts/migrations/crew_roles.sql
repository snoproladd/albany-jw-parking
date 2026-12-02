-- =============================================================================
-- crew_roles.sql   (3.4.0 — Crew Roles)
-- =============================================================================
-- Every seat on a shift location becomes a role of the shift's crew, instead
-- of one of three fixed slot types (keyman / keyman_asst / volunteer):
--
--   crew_roles            a crew's roles (category_id) or the department's
--                         (category_id NULL): name, short label, tier
--                         (lead / assistant / member), duties, requirement
--                         (a permission OR a position), default count, colour
--   crew_role_overrides   a crew's own duties text for a department-wide role
--   shift_role_slots      per shift location (schedule_assignments row) and
--                         role: Min / Target / Max. Seats drawn = Max; Min and
--                         Target colour them required / ideal / extra.
--   shift_slot_assignments.role_id, .duty   the seat's role, per-person duty
--   schedule_publish_snapshots.role_id      a role change re-notifies
--   schedule_violations type check          + 'missing_lead', 'role_requirement'
--
-- Seed (only crews that have no roles yet):
--   dbo:  Keyman (lead, K, needs shifts.lead), Keyman Asst (assistant, KA),
--         Volunteer (member, V)
--   demo: Lead (L, needs shifts.lead), Assistant (A), Volunteer (V)
-- Role slots come from today's numbers (only for locations without any):
--   lead 1/1/1 when shifts.has_keyman, assistant 1/1/1 when has_keyman_asst,
--   member = vol_min / volunteer_need / seats drawn, less the leaders —
--   the same seats the 3.1.0 grid draws.
-- Seats are pointed at the role of their slot_type's tier.
--
-- Unique key: uq_ssa_slot (schedule_assignment_id, slot_type, slot_index) is
-- replaced by uq_ssa_role_slot (schedule_assignment_id, role_id, slot_index)
-- WHERE role_id IS NOT NULL — two member roles both have a seat 0.
-- Because that index is filtered, any later script that writes
-- shift_slot_assignments must run with SET QUOTED_IDENTIFIER ON (sqlcmd -I,
-- or the SET at the top, as here).
--
-- Old columns stay for one release (has_keyman*, vol_*, slot_type), written
-- in step with the roles by 3.4.0, and are dropped in 3.8.2
-- (drop_legacy_seat_columns.sql). After that, steps 6 and 7 and the seat
-- summary skip themselves.
--
-- Run locally first, then production (Jake runs Azure) BEFORE deploying 3.4.0,
-- and once more right after deploying: a seat saved by the old code in
-- between gets its role then. Safe to re-run.
-- =============================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

-- Admin session: see and write every department's rows.
EXEC sp_set_session_context N'scope', N'system';
GO

DECLARE @schema SYSNAME, @sql NVARCHAR(MAX), @t SYSNAME;
DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'dbo'), (N'demo')) s(name);
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    IF OBJECT_ID(QUOTENAME(@schema) + N'.shift_slot_assignments', N'U') IS NULL
        PRINT CONCAT(@schema, ': shift_slot_assignments missing - skipped.');
    ELSE IF OBJECT_ID(QUOTENAME(@schema) + N'.scheduler_categories', N'U') IS NULL
        PRINT CONCAT(@schema, ': scheduler_categories missing - skipped.');
    ELSE IF OBJECT_ID(QUOTENAME(@schema) + N'.positions', N'U') IS NULL
        PRINT CONCAT(@schema, ': positions missing - run the 3.0 migrations first.');
    ELSE IF COL_LENGTH(QUOTENAME(@schema) + N'.schedule_assignments', N'department_id') IS NULL
        PRINT CONCAT(@schema, ': schedule_assignments.department_id missing - run the 3.0 migrations first.');
    ELSE
    BEGIN
        -- 1. crew_roles ----------------------------------------------------
        IF OBJECT_ID(QUOTENAME(@schema) + N'.crew_roles', N'U') IS NULL
        BEGIN
            -- CAST to NVARCHAR(MAX) first so the batch is never cut at 4000 characters.
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
CREATE TABLE ' + QUOTENAME(@schema) + N'.crew_roles (
    id                    INT IDENTITY(1,1) NOT NULL,
    department_id         INT NOT NULL
        CONSTRAINT df_' + @schema + N'_cr_department_id DEFAULT (CAST(SESSION_CONTEXT(N''department_id'') AS INT)),
    category_id           INT NULL,
    name                  NVARCHAR(60) NOT NULL,
    short_label           NVARCHAR(12) NOT NULL,
    tier                  VARCHAR(10)  NOT NULL,
    duties                NVARCHAR(300) NULL,
    required_permission   NVARCHAR(60) NULL,
    required_position_id  INT NULL,
    default_count         INT NOT NULL CONSTRAINT df_' + @schema + N'_cr_default_count DEFAULT (0),
    color                 VARCHAR(7)   NULL,
    icon                  NVARCHAR(60) NULL,
    sort_order            INT NOT NULL CONSTRAINT df_' + @schema + N'_cr_sort_order DEFAULT (0),
    active                BIT NOT NULL CONSTRAINT df_' + @schema + N'_cr_active DEFAULT (1),
    created_at            DATETIME2(0) NOT NULL CONSTRAINT df_' + @schema + N'_cr_created_at DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT PK_' + @schema + N'_crew_roles PRIMARY KEY (id),
    CONSTRAINT CK_' + @schema + N'_cr_tier CHECK (tier IN (''lead'', ''assistant'', ''member'')),
    CONSTRAINT CK_' + @schema + N'_cr_one_requirement
        CHECK (required_permission IS NULL OR required_position_id IS NULL),
    CONSTRAINT CK_' + @schema + N'_cr_default_count CHECK (default_count >= 0),
    CONSTRAINT FK_' + @schema + N'_cr_department FOREIGN KEY (department_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.departments (id),
    CONSTRAINT FK_' + @schema + N'_cr_category FOREIGN KEY (category_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.scheduler_categories (id),
    CONSTRAINT FK_' + @schema + N'_cr_position FOREIGN KEY (required_position_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.positions (id) ON DELETE SET NULL
);
CREATE INDEX IX_' + @schema + N'_cr_department ON ' + QUOTENAME(@schema) + N'.crew_roles (department_id);
CREATE INDEX IX_' + @schema + N'_cr_category ON ' + QUOTENAME(@schema) + N'.crew_roles (category_id);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': crew_roles created.');
        END
        ELSE PRINT CONCAT(@schema, ': crew_roles already exists.');

        -- 2. crew_role_overrides --------------------------------------------
        IF OBJECT_ID(QUOTENAME(@schema) + N'.crew_role_overrides', N'U') IS NULL
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
CREATE TABLE ' + QUOTENAME(@schema) + N'.crew_role_overrides (
    role_id        INT NOT NULL,
    category_id    INT NOT NULL,
    department_id  INT NOT NULL
        CONSTRAINT df_' + @schema + N'_cro_department_id DEFAULT (CAST(SESSION_CONTEXT(N''department_id'') AS INT)),
    duties         NVARCHAR(300) NOT NULL,
    CONSTRAINT PK_' + @schema + N'_crew_role_overrides PRIMARY KEY (role_id, category_id),
    CONSTRAINT FK_' + @schema + N'_cro_role FOREIGN KEY (role_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.crew_roles (id) ON DELETE CASCADE,
    CONSTRAINT FK_' + @schema + N'_cro_category FOREIGN KEY (category_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.scheduler_categories (id),
    CONSTRAINT FK_' + @schema + N'_cro_department FOREIGN KEY (department_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.departments (id)
);
CREATE INDEX IX_' + @schema + N'_cro_department ON ' + QUOTENAME(@schema) + N'.crew_role_overrides (department_id);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': crew_role_overrides created.');
        END
        ELSE PRINT CONCAT(@schema, ': crew_role_overrides already exists.');

        -- 3. shift_role_slots -----------------------------------------------
        IF OBJECT_ID(QUOTENAME(@schema) + N'.shift_role_slots', N'U') IS NULL
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
CREATE TABLE ' + QUOTENAME(@schema) + N'.shift_role_slots (
    schedule_assignment_id  INT NOT NULL,
    role_id                 INT NOT NULL,
    department_id           INT NOT NULL
        CONSTRAINT df_' + @schema + N'_srs_department_id DEFAULT (CAST(SESSION_CONTEXT(N''department_id'') AS INT)),
    min_count               INT NOT NULL CONSTRAINT df_' + @schema + N'_srs_min DEFAULT (0),
    target_count            INT NOT NULL CONSTRAINT df_' + @schema + N'_srs_target DEFAULT (0),
    max_count               INT NOT NULL CONSTRAINT df_' + @schema + N'_srs_max DEFAULT (0),
    CONSTRAINT PK_' + @schema + N'_shift_role_slots PRIMARY KEY (schedule_assignment_id, role_id),
    CONSTRAINT CK_' + @schema + N'_srs_counts
        CHECK (min_count >= 0 AND target_count >= 0 AND max_count >= 0),
    CONSTRAINT FK_' + @schema + N'_srs_assignment FOREIGN KEY (schedule_assignment_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.schedule_assignments (id) ON DELETE CASCADE,
    CONSTRAINT FK_' + @schema + N'_srs_role FOREIGN KEY (role_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.crew_roles (id),
    CONSTRAINT FK_' + @schema + N'_srs_department FOREIGN KEY (department_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.departments (id)
);
CREATE INDEX IX_' + @schema + N'_srs_role ON ' + QUOTENAME(@schema) + N'.shift_role_slots (role_id);
CREATE INDEX IX_' + @schema + N'_srs_department ON ' + QUOTENAME(@schema) + N'.shift_role_slots (department_id);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': shift_role_slots created.');
        END
        ELSE PRINT CONCAT(@schema, ': shift_role_slots already exists.');

        -- 4. New columns ----------------------------------------------------
        IF COL_LENGTH(QUOTENAME(@schema) + N'.shift_slot_assignments', N'role_id') IS NULL
        BEGIN
            SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.shift_slot_assignments ADD role_id INT NULL
    CONSTRAINT FK_' + @schema + N'_ssa_role FOREIGN KEY REFERENCES ' + QUOTENAME(@schema) + N'.crew_roles (id);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': shift_slot_assignments.role_id added.');
        END
        ELSE PRINT CONCAT(@schema, ': shift_slot_assignments.role_id already exists.');

        IF COL_LENGTH(QUOTENAME(@schema) + N'.shift_slot_assignments', N'duty') IS NULL
        BEGIN
            SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.shift_slot_assignments ADD duty NVARCHAR(200) NULL;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': shift_slot_assignments.duty added.');
        END
        ELSE PRINT CONCAT(@schema, ': shift_slot_assignments.duty already exists.');

        IF OBJECT_ID(QUOTENAME(@schema) + N'.schedule_publish_snapshots', N'U') IS NULL
            PRINT CONCAT(@schema, ': schedule_publish_snapshots missing - role_id not added.');
        ELSE IF COL_LENGTH(QUOTENAME(@schema) + N'.schedule_publish_snapshots', N'role_id') IS NULL
        BEGIN
            SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.schedule_publish_snapshots ADD role_id INT NULL;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': schedule_publish_snapshots.role_id added.');
        END
        ELSE PRINT CONCAT(@schema, ': schedule_publish_snapshots.role_id already exists.');

        -- 5. Seed roles for crews that have none ---------------------------
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
INSERT INTO ' + QUOTENAME(@schema) + N'.crew_roles
    (department_id, category_id, name, short_label, tier, required_permission, default_count, sort_order)
SELECT sc.department_id, sc.id, v.name, v.short_label, v.tier, v.required_permission, v.default_count, v.sort_order
FROM   ' + QUOTENAME(@schema) + N'.scheduler_categories sc
CROSS JOIN (VALUES
    (' + CASE WHEN @schema = N'demo' THEN N'N''Lead'',        N''L''' ELSE N'N''Keyman'',      N''K''' END + N',  ''lead'',      N''shifts.lead'', 1, 1),
    (' + CASE WHEN @schema = N'demo' THEN N'N''Assistant'',   N''A''' ELSE N'N''Keyman Asst'', N''KA''' END + N', ''assistant'', NULL,            1, 2),
    (N''Volunteer'',   N''V'',  ''member'',    NULL,            0, 3)
) AS v(name, short_label, tier, required_permission, default_count, sort_order)
WHERE  NOT EXISTS (SELECT 1 FROM ' + QUOTENAME(@schema) + N'.crew_roles r WHERE r.category_id = sc.id);
PRINT CONCAT(''' + @schema + N': '', @@ROWCOUNT, '' crew roles seeded.'');';
        EXEC sp_executesql @sql;

        -- 6. Role slots from today''s numbers (locations with none) ----------
        IF COL_LENGTH(QUOTENAME(@schema) + N'.shifts', N'has_keyman') IS NULL
           OR COL_LENGTH(QUOTENAME(@schema) + N'.schedule_assignments', N'vol_max') IS NULL
            PRINT CONCAT(@schema, ': old seat numbers already dropped (3.8.2) - role slots not seeded.');
        ELSE
        BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
INSERT INTO ' + QUOTENAME(@schema) + N'.shift_role_slots
    (schedule_assignment_id, role_id, department_id, min_count, target_count, max_count)
SELECT sa.id, x.role_id, sa.department_id, x.mn, x.tg, x.mx
FROM   ' + QUOTENAME(@schema) + N'.schedule_assignments sa
JOIN   ' + QUOTENAME(@schema) + N'.shifts sh ON sh.id = sa.shift_id
CROSS APPLY (SELECT ISNULL(CAST(sh.has_keyman AS INT), 0)      AS km,
                    ISNULL(CAST(sh.has_keyman_asst AS INT), 0) AS ka) k
CROSS APPLY (SELECT
    (SELECT TOP 1 r.id FROM ' + QUOTENAME(@schema) + N'.crew_roles r
     WHERE r.category_id = sh.category_id AND r.tier = ''lead''      AND r.active = 1
     ORDER BY r.sort_order, r.id) AS lead_id,
    (SELECT TOP 1 r.id FROM ' + QUOTENAME(@schema) + N'.crew_roles r
     WHERE r.category_id = sh.category_id AND r.tier = ''assistant'' AND r.active = 1
     ORDER BY r.sort_order, r.id) AS asst_id,
    (SELECT TOP 1 r.id FROM ' + QUOTENAME(@schema) + N'.crew_roles r
     WHERE r.category_id = sh.category_id AND r.tier = ''member''    AND r.active = 1
     ORDER BY r.sort_order, r.id) AS member_id) d
CROSS APPLY (SELECT
    ISNULL(sa.vol_min, 0) - k.km - k.ka                             AS mn_raw,
    ISNULL(sa.volunteer_need, 0) - k.km - k.ka                      AS tg_raw,
    COALESCE(NULLIF(sa.vol_max, 0), sa.volunteer_need, 0) - k.km - k.ka AS mx_raw) m
CROSS APPLY (VALUES
    (d.lead_id, k.km, k.km, k.km),
    (d.asst_id, k.ka, k.ka, k.ka),
    (d.member_id,
     CASE WHEN m.mn_raw < 0 THEN 0 ELSE m.mn_raw END,
     CASE WHEN m.tg_raw < 0 THEN 0 ELSE m.tg_raw END,
     CASE WHEN m.mx_raw < 0 THEN 0 ELSE m.mx_raw END)
) AS x(role_id, mn, tg, mx)
WHERE  sh.category_id IS NOT NULL
  AND  x.role_id IS NOT NULL
  AND  (x.mn > 0 OR x.tg > 0 OR x.mx > 0)
  AND  NOT EXISTS (SELECT 1 FROM ' + QUOTENAME(@schema) + N'.shift_role_slots rs
                   WHERE rs.schedule_assignment_id = sa.id);
PRINT CONCAT(''' + @schema + N': '', @@ROWCOUNT, '' role slot rows added.'');';
        EXEC sp_executesql @sql;
        END

        -- 7. Point seats at their role --------------------------------------
        IF COL_LENGTH(QUOTENAME(@schema) + N'.shift_slot_assignments', N'slot_type') IS NULL
            PRINT CONCAT(@schema, ': slot_type already dropped (3.8.2) - every seat has its role.');
        ELSE
        BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
UPDATE ssa
SET    role_id = x.role_id
FROM   ' + QUOTENAME(@schema) + N'.shift_slot_assignments ssa
CROSS APPLY (
    SELECT TOP 1 rs.role_id
    FROM   ' + QUOTENAME(@schema) + N'.shift_role_slots rs
    JOIN   ' + QUOTENAME(@schema) + N'.crew_roles r ON r.id = rs.role_id
    WHERE  rs.schedule_assignment_id = ssa.schedule_assignment_id
      AND  r.tier = CASE ssa.slot_type WHEN N''keyman''      THEN ''lead''
                                       WHEN N''keyman_asst'' THEN ''assistant''
                                       ELSE ''member'' END
    ORDER  BY CASE WHEN r.category_id IS NULL THEN 1 ELSE 0 END, r.sort_order, r.id
) x
WHERE  ssa.role_id IS NULL;
PRINT CONCAT(''' + @schema + N': '', @@ROWCOUNT, '' seats pointed at their role.'');';
        EXEC sp_executesql @sql;
        END

        -- 8. Unique key by role ---------------------------------------------
        -- uq_ssa_slot may be a UNIQUE constraint (DROP CONSTRAINT) or a plain
        -- unique index (DROP INDEX), depending on how the database was built.
        IF EXISTS (SELECT 1 FROM sys.key_constraints
                   WHERE name = N'uq_ssa_slot'
                     AND parent_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.shift_slot_assignments'))
        BEGIN
            SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.shift_slot_assignments DROP CONSTRAINT uq_ssa_slot;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': uq_ssa_slot constraint dropped.');
        END
        ELSE IF EXISTS (SELECT 1 FROM sys.indexes
                        WHERE name = N'uq_ssa_slot'
                          AND object_id = OBJECT_ID(QUOTENAME(@schema) + N'.shift_slot_assignments'))
        BEGIN
            SET @sql = N'DROP INDEX uq_ssa_slot ON ' + QUOTENAME(@schema) + N'.shift_slot_assignments;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': uq_ssa_slot index dropped.');
        END

        IF NOT EXISTS (SELECT 1 FROM sys.indexes
                       WHERE name = N'uq_ssa_role_slot'
                         AND object_id = OBJECT_ID(QUOTENAME(@schema) + N'.shift_slot_assignments'))
        BEGIN
            SET @sql = N'CREATE UNIQUE NONCLUSTERED INDEX uq_ssa_role_slot ON '
                     + QUOTENAME(@schema) + N'.shift_slot_assignments (schedule_assignment_id, role_id, slot_index)
    WHERE role_id IS NOT NULL;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': uq_ssa_role_slot created.');
        END
        ELSE PRINT CONCAT(@schema, ': uq_ssa_role_slot already exists.');

        -- 9. Row-level security ---------------------------------------------
        IF OBJECT_ID(QUOTENAME(@schema) + N'.rls_department', N'SP') IS NULL
            PRINT CONCAT(@schema, ': rls_department missing - run department_rls.sql first.');
        ELSE
        BEGIN
            DECLARE rls_cursor CURSOR LOCAL FAST_FORWARD FOR
                SELECT name FROM (VALUES (N'crew_roles'), (N'crew_role_overrides'), (N'shift_role_slots')) t(name);
            OPEN rls_cursor;
            FETCH NEXT FROM rls_cursor INTO @t;
            WHILE @@FETCH_STATUS = 0
            BEGIN
                IF EXISTS (SELECT 1 FROM sys.security_predicates sp
                           WHERE sp.object_id = OBJECT_ID(QUOTENAME(@schema) + N'.rls_department')
                             AND sp.target_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.' + QUOTENAME(@t)))
                    PRINT CONCAT(@schema, ': ', @t, ' already in rls_department.');
                ELSE
                BEGIN
                    SET @sql = N'ALTER SECURITY POLICY ' + QUOTENAME(@schema) + N'.rls_department' + CHAR(10)
                             + N'ADD FILTER PREDICATE ' + QUOTENAME(@schema) + N'.fn_rls_department(department_id) ON '
                             + QUOTENAME(@schema) + N'.' + QUOTENAME(@t) + N',' + CHAR(10)
                             + N'ADD BLOCK PREDICATE ' + QUOTENAME(@schema) + N'.fn_rls_department(department_id) ON '
                             + QUOTENAME(@schema) + N'.' + QUOTENAME(@t) + N' AFTER INSERT,' + CHAR(10)
                             + N'ADD BLOCK PREDICATE ' + QUOTENAME(@schema) + N'.fn_rls_department(department_id) ON '
                             + QUOTENAME(@schema) + N'.' + QUOTENAME(@t) + N' AFTER UPDATE;';
                    EXEC sp_executesql @sql;
                    PRINT CONCAT(@schema, ': ', @t, ' added to rls_department.');
                END
                FETCH NEXT FROM rls_cursor INTO @t;
            END
            CLOSE rls_cursor;
            DEALLOCATE rls_cursor;
        END

        -- 9b. Schedule Analysis types (step 4): 'missing_lead' for a lead
        --     role below its Min, 'role_requirement' for someone seated in a
        --     role whose requirement they don't meet ----------------------
        IF OBJECT_ID(QUOTENAME(@schema) + N'.schedule_violations', N'U') IS NULL
            PRINT CONCAT(@schema, ': schedule_violations missing - type check skipped.');
        ELSE IF EXISTS (SELECT 1 FROM sys.check_constraints cc
                        WHERE cc.parent_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.schedule_violations')
                          AND cc.name = N'CK_' + @schema + N'_sv_type'
                          AND cc.definition LIKE N'%role_requirement%')
            PRINT CONCAT(@schema, ': schedule_violations type check already allows the role types.');
        ELSE
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
IF EXISTS (SELECT 1 FROM sys.check_constraints
           WHERE parent_object_id = OBJECT_ID(N''' + QUOTENAME(@schema) + N'.schedule_violations'')
             AND name = N''CK_' + @schema + N'_sv_type'')
    ALTER TABLE ' + QUOTENAME(@schema) + N'.schedule_violations DROP CONSTRAINT CK_' + @schema + N'_sv_type;
ALTER TABLE ' + QUOTENAME(@schema) + N'.schedule_violations ADD CONSTRAINT CK_' + @schema + N'_sv_type CHECK (violation_type IN (
    ''time_overlap'', ''double_booking'', ''blackout_violation'',
    ''pre_session_overload'', ''post_session_overload'',
    ''understaffed'', ''missing_lead'', ''role_requirement'',
    ''daily_load'', ''coverage_gap'', ''ai_observation''
));';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': schedule_violations type check now allows missing_lead and role_requirement.');
        END

        -- 10. Counts to check ------------------------------------------------
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT ''' + @schema + N''' AS [schema], d.name AS department, sc.name AS crew,
       STRING_AGG(CONCAT(r.name, N'' ('', r.short_label, N'')''), N'', '')
           WITHIN GROUP (ORDER BY r.sort_order, r.id) AS roles
FROM   ' + QUOTENAME(@schema) + N'.scheduler_categories sc
JOIN   ' + QUOTENAME(@schema) + N'.departments d ON d.id = sc.department_id
LEFT JOIN ' + QUOTENAME(@schema) + N'.crew_roles r ON r.category_id = sc.id
GROUP  BY d.name, sc.name, sc.sort_order
ORDER  BY d.name, sc.sort_order, sc.name;

SELECT ''' + @schema + N''' AS [schema], r.tier,
       COUNT(*)            AS locations,
       SUM(rs.max_count)   AS seats,
       SUM(rs.min_count)   AS required
FROM   ' + QUOTENAME(@schema) + N'.shift_role_slots rs
JOIN   ' + QUOTENAME(@schema) + N'.crew_roles r ON r.id = rs.role_id
GROUP  BY r.tier
ORDER  BY CASE r.tier WHEN ''lead'' THEN 0 WHEN ''assistant'' THEN 1 ELSE 2 END;';
        EXEC sp_executesql @sql;

        IF COL_LENGTH(QUOTENAME(@schema) + N'.shift_slot_assignments', N'slot_type') IS NOT NULL
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SELECT ''' + @schema + N''' AS [schema], ssa.slot_type,
       SUM(CASE WHEN ssa.role_id IS NOT NULL THEN 1 ELSE 0 END) AS seats_with_role,
       SUM(CASE WHEN ssa.role_id IS NULL     THEN 1 ELSE 0 END) AS seats_without_role
FROM   ' + QUOTENAME(@schema) + N'.shift_slot_assignments ssa
GROUP  BY ssa.slot_type
ORDER  BY ssa.slot_type;';
            EXEC sp_executesql @sql;
        END
    END
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== crew_roles.sql complete ===';
GO
