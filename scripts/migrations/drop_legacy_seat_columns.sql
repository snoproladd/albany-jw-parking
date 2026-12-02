-- =============================================================================
-- drop_legacy_seat_columns.sql   (3.8.2 — run AFTER deploying 3.8.2)
-- =============================================================================
-- Drops the columns that crew roles (3.4.0) and crews by data (3.3.0)
-- replaced. 3.8.2 code neither reads nor writes them; 3.8.1 code still does,
-- so never run this before the deploy.
--
--   shifts                      has_keyman, has_keyman_asst, volunteer_need
--   schedule_assignments        vol_min, volunteer_need, vol_max
--   shift_slot_assignments      slot_type
--   schedule_publish_snapshots  slot_type
--   volunteer_in                crew_lots_garages, crew_signs, crew_security,
--                               crew_dropoff_pickup, crew_mobile_support, crew_desk
--
-- Per schema:
--   1. Stop (FAIL, schema skipped) if any seat has no role.
--   2. Fill schedule_publish_snapshots.role_id still empty (same rule as
--      legacy_columns_prepare.sql), while slot_type is still there.
--   3. shift_slot_assignments.role_id becomes NOT NULL; the filtered unique
--      key uq_ssa_role_slot (WHERE role_id IS NOT NULL) is rebuilt without
--      the filter, and FK_<schema>_ssa_role is put back as it was. Scripts
--      writing seats no longer need QUOTED_IDENTIFIER ON for that index.
--   4. Each column's defaults, checks, indexes and statistics go, then the
--      column.
--
-- Order for 3.8.2:
--   scripts\checkLegacyColumns.sql
--   scripts\migrations\legacy_columns_prepare.sql   (before the deploy)
--   deploy 3.8.2
--   scripts\migrations\drop_legacy_seat_columns.sql <- this file
--
-- Local:
--   sqlcmd -S "tcp:localhost,1433" -E -d albanyregional3_local -b -i "scripts\migrations\drop_legacy_seat_columns.sql" | Tee-Object logs\drop_legacy_seat_columns_local.log
-- Azure (Jake runs it, after the deploy):
--   sqlcmd -S albanyregional.database.windows.net -d albanyregional3 --authentication-method ActiveDirectoryAzCli -b -i "scripts\migrations\drop_legacy_seat_columns.sql" -o logs\drop_legacy_seat_columns_azure.log
--
-- Safe to re-run: every step checks first. Ends with an error (sqlcmd -b
-- exit code) if a schema was skipped.
-- =============================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET XACT_ABORT ON;
GO

-- Admin session: see and write every department's rows.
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

DECLARE @schema SYSNAME, @s NVARCHAR(300), @sql NVARCHAR(MAX), @n INT, @fails INT = 0,
        @tbl SYSNAME, @col SYSNAME, @obj SYSNAME, @kind NVARCHAR(20),
        @fk SYSNAME, @fkSql NVARCHAR(MAX);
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
       OR COL_LENGTH(@s + N'.shift_slot_assignments', N'role_id') IS NULL
    BEGIN
        PRINT CONCAT(@schema, ': no shift_slot_assignments.role_id (run crew_roles.sql first) - skipped.');
        GOTO next_schema;
    END

    -- 1. Every seat has a role ---------------------------------------------
    SET @sql = N'SELECT @n = COUNT(*) FROM ' + @s + N'.shift_slot_assignments WHERE role_id IS NULL;';
    EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
    IF @n > 0
    BEGIN
        PRINT CONCAT('FAIL  ', @schema, ': ', @n, ' seat(s) have no role - schema skipped. Run scripts\checkLegacyColumns.sql (check 1) to see them.');
        SET @fails += 1;
        GOTO next_schema;
    END
    PRINT CONCAT(@schema, ': every seat has a role.');

    -- 2. Publish snapshots: fill role_id while slot_type is still there ----
    IF OBJECT_ID(@s + N'.schedule_publish_snapshots', N'U') IS NOT NULL
       AND COL_LENGTH(@s + N'.schedule_publish_snapshots', N'slot_type') IS NOT NULL
       AND COL_LENGTH(@s + N'.schedule_publish_snapshots', N'role_id') IS NOT NULL
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
UPDATE sps
SET    role_id = pick.role_id
FROM   ' + @s + N'.schedule_publish_snapshots sps
JOIN   ' + @s + N'.shifts sh ON sh.id = sps.shift_id
CROSS APPLY (
    SELECT TOP 1 r.id AS role_id
    FROM ' + @s + N'.crew_roles r
    WHERE r.tier = CASE sps.slot_type WHEN N''keyman''      THEN ''lead''
                                      WHEN N''keyman_asst'' THEN ''assistant''
                                      ELSE ''member'' END
      AND (r.category_id = sh.category_id
           OR (r.category_id IS NULL AND r.department_id = sh.department_id))
    ORDER BY CASE WHEN r.category_id IS NULL THEN 1 ELSE 0 END, r.active DESC, r.sort_order, r.id
) pick
WHERE  sps.role_id IS NULL;
SET @n = @@ROWCOUNT;';
        EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
        PRINT CONCAT(@schema, ': ', @n, ' publish snapshot row(s) given a role.');
    END

    -- 3. role_id NOT NULL, unfiltered unique key ---------------------------
    IF EXISTS (SELECT 1 FROM sys.columns
               WHERE object_id = OBJECT_ID(@s + N'.shift_slot_assignments')
                 AND name COLLATE DATABASE_DEFAULT = N'role_id' AND is_nullable = 1)
    BEGIN
        BEGIN TRANSACTION;

        -- Foreign keys on role_id: remember, drop, put back afterwards.
        IF OBJECT_ID('tempdb..#fks') IS NOT NULL DROP TABLE #fks;
        CREATE TABLE #fks (name SYSNAME COLLATE DATABASE_DEFAULT, create_sql NVARCHAR(MAX) COLLATE DATABASE_DEFAULT);
        INSERT INTO #fks (name, create_sql)
        SELECT fk.name COLLATE DATABASE_DEFAULT,
               N'ALTER TABLE ' + @s + N'.shift_slot_assignments WITH CHECK ADD CONSTRAINT '
               + QUOTENAME(fk.name COLLATE DATABASE_DEFAULT) + N' FOREIGN KEY (role_id) REFERENCES '
               + QUOTENAME(OBJECT_SCHEMA_NAME(fk.referenced_object_id) COLLATE DATABASE_DEFAULT) + N'.'
               + QUOTENAME(OBJECT_NAME(fk.referenced_object_id) COLLATE DATABASE_DEFAULT) + N' ('
               + QUOTENAME(COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id) COLLATE DATABASE_DEFAULT) + N')'
               + CASE fk.delete_referential_action WHEN 1 THEN N' ON DELETE CASCADE'
                                                   WHEN 2 THEN N' ON DELETE SET NULL' ELSE N'' END + N';'
        FROM sys.foreign_keys fk
        JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
        WHERE fk.parent_object_id = OBJECT_ID(@s + N'.shift_slot_assignments')
          AND COL_NAME(fkc.parent_object_id, fkc.parent_column_id) COLLATE DATABASE_DEFAULT = N'role_id';

        DECLARE fk_cursor CURSOR LOCAL FAST_FORWARD FOR SELECT name FROM #fks;
        OPEN fk_cursor;
        FETCH NEXT FROM fk_cursor INTO @fk;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            SET @sql = N'ALTER TABLE ' + @s + N'.shift_slot_assignments DROP CONSTRAINT ' + QUOTENAME(@fk) + N';';
            EXEC sp_executesql @sql;
            FETCH NEXT FROM fk_cursor INTO @fk;
        END
        CLOSE fk_cursor;
        DEALLOCATE fk_cursor;

        -- Indexes and statistics on role_id (uq_ssa_role_slot and any other).
        IF OBJECT_ID('tempdb..#idx') IS NOT NULL DROP TABLE #idx;
        CREATE TABLE #idx (name SYSNAME COLLATE DATABASE_DEFAULT, kind NVARCHAR(20) COLLATE DATABASE_DEFAULT);
        INSERT INTO #idx (name, kind)
        SELECT DISTINCT i.name COLLATE DATABASE_DEFAULT,
               CASE WHEN i.is_unique_constraint = 1 THEN N'constraint' ELSE N'index' END
        FROM sys.indexes i
        JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
        WHERE i.object_id = OBJECT_ID(@s + N'.shift_slot_assignments')
          AND i.is_primary_key = 0
          AND COL_NAME(ic.object_id, ic.column_id) COLLATE DATABASE_DEFAULT = N'role_id'
        UNION
        SELECT st.name COLLATE DATABASE_DEFAULT, N'statistics'
        FROM sys.stats st
        JOIN sys.stats_columns sc ON sc.object_id = st.object_id AND sc.stats_id = st.stats_id
        WHERE st.object_id = OBJECT_ID(@s + N'.shift_slot_assignments')
          AND (st.user_created = 1 OR st.auto_created = 1)
          AND COL_NAME(sc.object_id, sc.column_id) COLLATE DATABASE_DEFAULT = N'role_id';

        DECLARE idx_cursor CURSOR LOCAL FAST_FORWARD FOR SELECT name, kind FROM #idx;
        OPEN idx_cursor;
        FETCH NEXT FROM idx_cursor INTO @obj, @kind;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            SET @sql = CASE @kind
                WHEN N'constraint' THEN N'ALTER TABLE ' + @s + N'.shift_slot_assignments DROP CONSTRAINT ' + QUOTENAME(@obj) + N';'
                WHEN N'index'      THEN N'DROP INDEX ' + QUOTENAME(@obj) + N' ON ' + @s + N'.shift_slot_assignments;'
                ELSE N'DROP STATISTICS ' + @s + N'.shift_slot_assignments.' + QUOTENAME(@obj) + N';' END;
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': ', @kind, ' ', @obj, ' on role_id dropped.');
            FETCH NEXT FROM idx_cursor INTO @obj, @kind;
        END
        CLOSE idx_cursor;
        DEALLOCATE idx_cursor;

        SET @sql = N'ALTER TABLE ' + @s + N'.shift_slot_assignments ALTER COLUMN role_id INT NOT NULL;';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': shift_slot_assignments.role_id is now NOT NULL.');

        SET @sql = N'CREATE UNIQUE NONCLUSTERED INDEX uq_ssa_role_slot ON ' + @s
                 + N'.shift_slot_assignments (schedule_assignment_id, role_id, slot_index);';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': uq_ssa_role_slot rebuilt without a filter.');

        DECLARE fk_add CURSOR LOCAL FAST_FORWARD FOR SELECT name, create_sql FROM #fks;
        OPEN fk_add;
        FETCH NEXT FROM fk_add INTO @fk, @fkSql;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            EXEC sp_executesql @fkSql;
            PRINT CONCAT(@schema, ': foreign key ', @fk, ' put back.');
            FETCH NEXT FROM fk_add INTO @fk, @fkSql;
        END
        CLOSE fk_add;
        DEALLOCATE fk_add;

        COMMIT TRANSACTION;
    END
    ELSE PRINT CONCAT(@schema, ': shift_slot_assignments.role_id already NOT NULL.');

    IF NOT EXISTS (SELECT 1 FROM sys.indexes
                   WHERE object_id = OBJECT_ID(@s + N'.shift_slot_assignments')
                     AND name COLLATE DATABASE_DEFAULT = N'uq_ssa_role_slot')
    BEGIN
        SET @sql = N'CREATE UNIQUE NONCLUSTERED INDEX uq_ssa_role_slot ON ' + @s
                 + N'.shift_slot_assignments (schedule_assignment_id, role_id, slot_index);';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': uq_ssa_role_slot created.');
    END

    -- 4. Drop the columns, dependents first ----------------------------------
    DECLARE drop_cursor CURSOR LOCAL FAST_FORWARD FOR
        SELECT l.tbl, l.col FROM #legacy l
        WHERE COL_LENGTH(@s + N'.' + l.tbl, l.col) IS NOT NULL;
    OPEN drop_cursor;
    FETCH NEXT FROM drop_cursor INTO @tbl, @col;
    SET @n = 0;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        BEGIN TRANSACTION;

        IF OBJECT_ID('tempdb..#dep') IS NOT NULL DROP TABLE #dep;
        CREATE TABLE #dep (name SYSNAME COLLATE DATABASE_DEFAULT, kind NVARCHAR(20) COLLATE DATABASE_DEFAULT);
        INSERT INTO #dep (name, kind)
        SELECT d.name COLLATE DATABASE_DEFAULT, N'constraint'
        FROM sys.default_constraints d
        JOIN sys.columns c ON c.object_id = d.parent_object_id AND c.column_id = d.parent_column_id
        WHERE d.parent_object_id = OBJECT_ID(@s + N'.' + @tbl) AND c.name COLLATE DATABASE_DEFAULT = @col
        UNION
        SELECT ck.name COLLATE DATABASE_DEFAULT, N'constraint'
        FROM sys.check_constraints ck
        WHERE ck.parent_object_id = OBJECT_ID(@s + N'.' + @tbl)
          AND (COL_NAME(ck.parent_object_id, ck.parent_column_id) COLLATE DATABASE_DEFAULT = @col
               OR ck.definition COLLATE DATABASE_DEFAULT LIKE N'%[[]' + @col + N']%')
        UNION
        SELECT i.name COLLATE DATABASE_DEFAULT,
               CASE WHEN i.is_unique_constraint = 1 THEN N'constraint' ELSE N'index' END
        FROM sys.indexes i
        JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
        WHERE i.object_id = OBJECT_ID(@s + N'.' + @tbl) AND i.is_primary_key = 0
          AND COL_NAME(ic.object_id, ic.column_id) COLLATE DATABASE_DEFAULT = @col
        UNION
        SELECT i.name COLLATE DATABASE_DEFAULT, N'index'
        FROM sys.indexes i
        WHERE i.object_id = OBJECT_ID(@s + N'.' + @tbl) AND i.has_filter = 1
          AND i.filter_definition COLLATE DATABASE_DEFAULT LIKE N'%[[]' + @col + N']%'
        UNION
        SELECT st.name COLLATE DATABASE_DEFAULT, N'statistics'
        FROM sys.stats st
        JOIN sys.stats_columns sc ON sc.object_id = st.object_id AND sc.stats_id = st.stats_id
        WHERE st.object_id = OBJECT_ID(@s + N'.' + @tbl)
          AND (st.user_created = 1 OR st.auto_created = 1)
          AND COL_NAME(sc.object_id, sc.column_id) COLLATE DATABASE_DEFAULT = @col;

        DECLARE dep_cursor CURSOR LOCAL FAST_FORWARD FOR SELECT name, kind FROM #dep;
        OPEN dep_cursor;
        FETCH NEXT FROM dep_cursor INTO @obj, @kind;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            SET @sql = CASE @kind
                WHEN N'constraint' THEN N'ALTER TABLE ' + @s + N'.' + QUOTENAME(@tbl) + N' DROP CONSTRAINT ' + QUOTENAME(@obj) + N';'
                WHEN N'index'      THEN N'DROP INDEX ' + QUOTENAME(@obj) + N' ON ' + @s + N'.' + QUOTENAME(@tbl) + N';'
                ELSE N'DROP STATISTICS ' + @s + N'.' + QUOTENAME(@tbl) + N'.' + QUOTENAME(@obj) + N';' END;
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': ', @kind, ' ', @obj, ' (', @tbl, '.', @col, ') dropped.');
            FETCH NEXT FROM dep_cursor INTO @obj, @kind;
        END
        CLOSE dep_cursor;
        DEALLOCATE dep_cursor;

        SET @sql = N'ALTER TABLE ' + @s + N'.' + QUOTENAME(@tbl) + N' DROP COLUMN ' + QUOTENAME(@col) + N';';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': ', @tbl, '.', @col, ' dropped.');
        SET @n += 1;

        COMMIT TRANSACTION;
        FETCH NEXT FROM drop_cursor INTO @tbl, @col;
    END
    CLOSE drop_cursor;
    DEALLOCATE drop_cursor;
    IF @n = 0 PRINT CONCAT(@schema, ': legacy columns already gone.');
    ELSE PRINT CONCAT(@schema, ': ', @n, ' legacy column(s) dropped.');

next_schema:
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;

PRINT '';
IF @fails > 0
    RAISERROR('drop_legacy_seat_columns.sql: %d schema(s) skipped - see FAIL above.', 16, 1, @fails);
ELSE
    PRINT '=== drop_legacy_seat_columns.sql complete ===';
GO
