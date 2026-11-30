-- =============================================================================
-- drop_roles.sql   (retire roles: phase 3d-8f, 2026-11-30)
-- =============================================================================
-- Positions replaced roles in 3.0. This removes what only the roles used,
-- in both schemas:
--
--   department_members.role          (and the role column in IX_<s>_dm_department)
--   role_permissions, roles          (the Permission Matrix tables)
--   capacity_alert_rules.recipient_role   (rules notify positions since 3d-5)
--   volunteer_in.extra_signs_placement, extra_parking_count
--                                    (now the Sign Placement and Parking Counter positions)
--   positions.legacy_role, legacy_extra   (the role each seeded position came
--                                    from; and from IX_<s>_positions_department)
--
-- ONE-WAY: the role data is gone afterwards; only backups have it. So each
-- schema is checked first and left alone (with an error) if it has members
-- but nobody holds a position, which means seedPositions.js hasn't run.
--
-- Production cutover: after seedPositions.js / verifyPositions.js and the
-- migrations that still read roles (capacity_alert_positions,
-- default_positions_backfill), before department_rls_enable.sql. The 3.0
-- code no longer reads or writes any of these. Runs in the system scope
-- (set below) so row-level security doesn't hide rows. Safe to re-run.
-- =============================================================================
SET NOCOUNT ON;
SET XACT_ABORT ON;
EXEC sp_set_session_context @key = N'scope', @value = N'system';
GO

DECLARE @schemas TABLE (name SYSNAME PRIMARY KEY);
INSERT INTO @schemas (name) VALUES (N'dbo'), (N'demo');

DECLARE @schema SYSNAME, @sql NVARCHAR(MAX), @members INT, @held INT;

DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR SELECT name FROM @schemas ORDER BY name;
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    PRINT CONCAT('=== ', @schema, ' ===');

    IF OBJECT_ID(QUOTENAME(@schema) + N'.department_members', N'U') IS NULL
       OR OBJECT_ID(QUOTENAME(@schema) + N'.member_positions', N'U') IS NULL
    BEGIN
        PRINT CONCAT(@schema, ': no department_members / member_positions tables - skipped.');
        GOTO next_schema;
    END

    -- ── Safety check: the positions seed must have run ─────────────────────
    SET @sql = N'SELECT @members = COUNT(*) FROM ' + QUOTENAME(@schema) + N'.department_members;
                 SELECT @held = COUNT(*) FROM ' + QUOTENAME(@schema) + N'.member_positions;';
    EXEC sp_executesql @sql, N'@members INT OUTPUT, @held INT OUTPUT', @members OUTPUT, @held OUTPUT;
    IF @members > 0 AND @held = 0
    BEGIN
        RAISERROR('%s: %d members but no member positions. Run seedPositions.js first; nothing dropped in this schema.', 16, 1, @schema, @members);
        GOTO next_schema;
    END
    PRINT CONCAT(@schema, ': ', @members, ' members, ', @held, ' member positions - OK to drop roles.');

    BEGIN TRANSACTION;

    -- ── Defaults, checks and indexes on the columns being dropped ──────────
    -- (named or not; the two indexes that only included them are rebuilt below).
    -- Catalog names and this table variable can differ in collation (Msg 468,
    -- found in the cutover rehearsal), hence COLLATE DATABASE_DEFAULT.
    DECLARE @cols TABLE (tbl SYSNAME, col SYSNAME);
    DELETE FROM @cols;
    INSERT INTO @cols (tbl, col) VALUES
        (N'department_members',   N'role'),
        (N'capacity_alert_rules', N'recipient_role'),
        (N'volunteer_in',         N'extra_signs_placement'),
        (N'volunteer_in',         N'extra_parking_count'),
        (N'positions',            N'legacy_role'),
        (N'positions',            N'legacy_extra');

    DECLARE @drop NVARCHAR(MAX);
    DECLARE dep_cursor CURSOR LOCAL FAST_FORWARD FOR
        SELECT CAST(N'ALTER TABLE ' + QUOTENAME(@schema) + N'.' + QUOTENAME(c.tbl)
               + N' DROP CONSTRAINT ' + QUOTENAME(dc.name COLLATE DATABASE_DEFAULT) + N';' AS NVARCHAR(1000))
        FROM @cols c
        JOIN sys.columns sc ON sc.object_id = OBJECT_ID(QUOTENAME(@schema) + N'.' + QUOTENAME(c.tbl)) AND sc.name = c.col COLLATE DATABASE_DEFAULT
        JOIN sys.default_constraints dc ON dc.parent_object_id = sc.object_id AND dc.parent_column_id = sc.column_id
        UNION ALL
        SELECT CAST(N'ALTER TABLE ' + QUOTENAME(@schema) + N'.' + QUOTENAME(c.tbl)
               + N' DROP CONSTRAINT ' + QUOTENAME(ck.name COLLATE DATABASE_DEFAULT) + N';' AS NVARCHAR(1000))
        FROM @cols c
        JOIN sys.columns sc ON sc.object_id = OBJECT_ID(QUOTENAME(@schema) + N'.' + QUOTENAME(c.tbl)) AND sc.name = c.col COLLATE DATABASE_DEFAULT
        JOIN sys.check_constraints ck ON ck.parent_object_id = sc.object_id AND ck.parent_column_id = sc.column_id
        UNION
        -- UNION (not ALL): an index holding two of the columns is dropped once.
        -- For UNION the text must be comparable (Msg 5335): a fixed length,
        -- and catalog names in the database's collation, so each statement
        -- has one collation, not a mix.
        SELECT CAST(N'DROP INDEX ' + QUOTENAME(i.name COLLATE DATABASE_DEFAULT) + N' ON ' + QUOTENAME(@schema) + N'.' + QUOTENAME(c.tbl) + N';' AS NVARCHAR(1000))
        FROM @cols c
        JOIN sys.columns sc ON sc.object_id = OBJECT_ID(QUOTENAME(@schema) + N'.' + QUOTENAME(c.tbl)) AND sc.name = c.col COLLATE DATABASE_DEFAULT
        JOIN sys.index_columns ic ON ic.object_id = sc.object_id AND ic.column_id = sc.column_id
        JOIN sys.indexes i ON i.object_id = ic.object_id AND i.index_id = ic.index_id
        WHERE i.is_primary_key = 0 AND i.is_unique_constraint = 0;
    OPEN dep_cursor;
    FETCH NEXT FROM dep_cursor INTO @drop;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        PRINT CONCAT('  ', @drop);
        EXEC sp_executesql @drop;
        FETCH NEXT FROM dep_cursor INTO @drop;
    END
    CLOSE dep_cursor;
    DEALLOCATE dep_cursor;

    -- ── The columns ────────────────────────────────────────────────────────
    DECLARE @tbl SYSNAME, @col SYSNAME;
    DECLARE col_cursor CURSOR LOCAL FAST_FORWARD FOR SELECT tbl, col FROM @cols;
    OPEN col_cursor;
    FETCH NEXT FROM col_cursor INTO @tbl, @col;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        IF COL_LENGTH(QUOTENAME(@schema) + N'.' + QUOTENAME(@tbl), @col) IS NOT NULL
        BEGIN
            SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.' + QUOTENAME(@tbl) + N' DROP COLUMN ' + QUOTENAME(@col) + N';';
            EXEC sp_executesql @sql;
            PRINT CONCAT('  dropped ', @schema, '.', @tbl, '.', @col);
        END
        ELSE PRINT CONCAT('  ', @schema, '.', @tbl, '.', @col, ' already gone - skipped');
        FETCH NEXT FROM col_cursor INTO @tbl, @col;
    END
    CLOSE col_cursor;
    DEALLOCATE col_cursor;

    -- ── Rebuild the two indexes without the dropped columns ────────────────
    IF NOT EXISTS (SELECT 1 FROM sys.indexes
                   WHERE object_id = OBJECT_ID(QUOTENAME(@schema) + N'.department_members')
                     AND name = N'IX_' + @schema + N'_dm_department')
    BEGIN
        SET @sql = N'CREATE NONCLUSTERED INDEX ' + QUOTENAME(N'IX_' + @schema + N'_dm_department')
                 + N' ON ' + QUOTENAME(@schema) + N'.department_members (department_id) INCLUDE (active_current_year);';
        EXEC sp_executesql @sql;
        PRINT CONCAT('  rebuilt IX_', @schema, '_dm_department (department_id) INCLUDE (active_current_year)');
    END

    IF OBJECT_ID(QUOTENAME(@schema) + N'.positions', N'U') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes
                       WHERE object_id = OBJECT_ID(QUOTENAME(@schema) + N'.positions')
                         AND name = N'IX_' + @schema + N'_positions_department')
    BEGIN
        SET @sql = N'CREATE NONCLUSTERED INDEX ' + QUOTENAME(N'IX_' + @schema + N'_positions_department')
                 + N' ON ' + QUOTENAME(@schema) + N'.positions (department_id) INCLUDE (active);';
        EXEC sp_executesql @sql;
        PRINT CONCAT('  rebuilt IX_', @schema, '_positions_department (department_id) INCLUDE (active)');
    END

    -- ── The Permission Matrix tables ───────────────────────────────────────
    IF OBJECT_ID(QUOTENAME(@schema) + N'.role_permissions', N'U') IS NOT NULL
    BEGIN
        SET @sql = N'DROP TABLE ' + QUOTENAME(@schema) + N'.role_permissions;';
        EXEC sp_executesql @sql;
        PRINT CONCAT('  dropped table ', @schema, '.role_permissions');
    END
    ELSE PRINT CONCAT('  ', @schema, '.role_permissions already gone - skipped');

    IF OBJECT_ID(QUOTENAME(@schema) + N'.roles', N'U') IS NOT NULL
    BEGIN
        SET @sql = N'DROP TABLE ' + QUOTENAME(@schema) + N'.roles;';
        EXEC sp_executesql @sql;
        PRINT CONCAT('  dropped table ', @schema, '.roles');
    END
    ELSE PRINT CONCAT('  ', @schema, '.roles already gone - skipped');

    COMMIT TRANSACTION;
    PRINT CONCAT(@schema, ': roles retired.');

    next_schema:
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

-- ── Verify ───────────────────────────────────────────────────────────────────
SELECT s.name AS [schema], t.name AS [table], c.name AS [column_still_present]
FROM sys.columns c
JOIN sys.tables t ON t.object_id = c.object_id
JOIN sys.schemas s ON s.schema_id = t.schema_id
WHERE s.name IN (N'dbo', N'demo')
  AND ((t.name = N'department_members' AND c.name = N'role')
    OR (t.name = N'capacity_alert_rules' AND c.name = N'recipient_role')
    OR (t.name = N'volunteer_in' AND c.name IN (N'extra_signs_placement', N'extra_parking_count'))
    OR (t.name = N'positions' AND c.name IN (N'legacy_role', N'legacy_extra'))
    OR t.name IN (N'role_permissions', N'roles'));
GO

PRINT '=== drop_roles.sql complete (an empty list above means everything is gone) ===';
GO
