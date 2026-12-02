-- =============================================================================
-- legacy_columns_prepare.sql   (3.8.2 — run BEFORE deploying 3.8.2)
-- =============================================================================
-- Gets the database ready for 3.8.2 code, which no longer writes the
-- pre-3.4.0 seat columns or the pre-3.3.0 crew columns. Nothing is dropped
-- here; 3.8.1 code keeps working after it.
--
--   1. Any legacy column that is NOT NULL with no default becomes nullable,
--      so 3.8.2 inserts work until drop_legacy_seat_columns.sql runs.
--      (Locally that is shift_slot_assignments.slot_type, in both schemas.)
--   2. schedule_publish_snapshots.role_id is filled where it is empty (rows
--      saved before 3.4.0): the shift's crew role of the slot_type's tier,
--      first by sort order, else the department-wide role of that tier.
--      Then the next publish compares by role and re-notifies only real
--      changes.
--
-- Order for 3.8.2:
--   scripts\checkLegacyColumns.sql         (read-only; check 7 shows step 1's columns)
--   scripts\migrations\legacy_columns_prepare.sql   <- this file, before the deploy
--   deploy 3.8.2
--   scripts\migrations\drop_legacy_seat_columns.sql (after the deploy)
--
-- Local:
--   sqlcmd -S "tcp:localhost,1433" -E -d albanyregional3_local -b -i "scripts\migrations\legacy_columns_prepare.sql" | Tee-Object logs\legacy_columns_prepare_local.log
-- Azure (Jake runs it):
--   sqlcmd -S albanyregional.database.windows.net -d albanyregional3 --authentication-method ActiveDirectoryAzCli -b -i "scripts\migrations\legacy_columns_prepare.sql" -o logs\legacy_columns_prepare_azure.log
--
-- Safe to re-run; does nothing once the columns are gone.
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

DECLARE @schema SYSNAME, @s NVARCHAR(300), @sql NVARCHAR(MAX), @n INT,
        @tbl SYSNAME, @col SYSNAME, @type NVARCHAR(200);
DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'dbo'), (N'demo')) s(name);
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @s = QUOTENAME(@schema);
    PRINT '';
    PRINT CONCAT('==================== ', @schema, ' ====================');

    -- 1. NOT NULL with no default -> nullable ------------------------------
    DECLARE col_cursor CURSOR LOCAL FAST_FORWARD FOR
        SELECT l.tbl, l.col,
               CASE WHEN t.name IN (N'nvarchar', N'nchar')
                        THEN t.name + N'(' + CASE WHEN c.max_length = -1 THEN N'MAX'
                                                  ELSE CAST(c.max_length / 2 AS NVARCHAR(10)) END + N')'
                    WHEN t.name IN (N'varchar', N'char', N'varbinary', N'binary')
                        THEN t.name + N'(' + CASE WHEN c.max_length = -1 THEN N'MAX'
                                                  ELSE CAST(c.max_length AS NVARCHAR(10)) END + N')'
                    WHEN t.name IN (N'decimal', N'numeric')
                        THEN t.name + N'(' + CAST(c.precision AS NVARCHAR(10)) + N',' + CAST(c.scale AS NVARCHAR(10)) + N')'
                    ELSE t.name END COLLATE DATABASE_DEFAULT
               + CASE WHEN c.collation_name IS NOT NULL
                      THEN N' COLLATE ' + c.collation_name COLLATE DATABASE_DEFAULT ELSE N'' END
        FROM #legacy l
        JOIN sys.columns c ON c.object_id = OBJECT_ID(@s + N'.' + l.tbl) AND c.name COLLATE DATABASE_DEFAULT = l.col
        JOIN sys.types t   ON t.user_type_id = c.user_type_id
        WHERE c.is_nullable = 0 AND c.default_object_id = 0;
    OPEN col_cursor;
    FETCH NEXT FROM col_cursor INTO @tbl, @col, @type;
    SET @n = 0;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        SET @sql = N'ALTER TABLE ' + @s + N'.' + QUOTENAME(@tbl) + N' ALTER COLUMN ' + QUOTENAME(@col) + N' ' + @type + N' NULL;';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': ', @tbl, '.', @col, ' (', @type, ') is now nullable.');
        SET @n += 1;
        FETCH NEXT FROM col_cursor INTO @tbl, @col, @type;
    END
    CLOSE col_cursor;
    DEALLOCATE col_cursor;
    IF @n = 0 PRINT CONCAT(@schema, ': no NOT NULL legacy columns without a default.');

    -- 2. Fill schedule_publish_snapshots.role_id ----------------------------
    IF OBJECT_ID(@s + N'.schedule_publish_snapshots', N'U') IS NULL
        PRINT CONCAT(@schema, ': no schedule_publish_snapshots - skipped.');
    ELSE IF COL_LENGTH(@s + N'.schedule_publish_snapshots', N'slot_type') IS NULL
        PRINT CONCAT(@schema, ': snapshot slot_type already dropped - nothing to fill from.');
    ELSE IF COL_LENGTH(@s + N'.schedule_publish_snapshots', N'role_id') IS NULL
        PRINT CONCAT(@schema, ': snapshot role_id missing - run crew_roles.sql first.');
    ELSE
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

        SET @sql = N'SELECT @n = COUNT(*) FROM ' + @s + N'.schedule_publish_snapshots WHERE role_id IS NULL;';
        EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @n OUTPUT;
        IF @n > 0 PRINT CONCAT(@schema, ': ', @n, ' snapshot row(s) still without a role (shift gone or crew-less) - the next publish counts them as changed.');
    END

    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '';
PRINT '=== legacy_columns_prepare.sql complete ===';
GO
