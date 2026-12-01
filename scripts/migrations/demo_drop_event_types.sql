-- =============================================================================
-- demo_drop_event_types.sql   (3.8.1 — demo clean-up)
-- =============================================================================
-- Removes what the demo schema kept from before crews replaced event types
-- (dbo lost these long ago; scripts/seedDemo.js stopped using them in 3.8.1):
--
--   demo.shifts.department        column
--   demo.shifts.event_type_id     column
--   demo.event_view_sensitivity   table
--   demo.event_types              table
--
-- For each, first removes whatever would block the drop: foreign keys,
-- default and check constraints, indexes on the column, and row-level
-- security predicates on the table. Stops without changing anything if a
-- view, function or procedure still uses one of them (it prints which).
--
-- Run with sqlcmd -b (as the commands in this project do): the preflight's
-- error then stops the script before anything is dropped.
--
-- demo schema only. Run locally first, then production (Jake runs Azure).
-- Needs no app deploy: no code reads these. Safe to re-run (skips what is
-- already gone).
-- =============================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

-- Admin session: see every department's rows.
EXEC sp_set_session_context N'scope', N'system';
GO

-- 0. Preflight: nothing else (views, functions, procedures) may use them.
DECLARE @blockers TABLE (referencing NVARCHAR(400), referenced NVARCHAR(200));

INSERT INTO @blockers (referencing, referenced)
-- Catalog columns and the database can have different collations, so every
-- piece is brought to the database's before joining them.
SELECT DISTINCT
       CONCAT(OBJECT_SCHEMA_NAME(d.referencing_id) COLLATE DATABASE_DEFAULT, N'.',
              OBJECT_NAME(d.referencing_id) COLLATE DATABASE_DEFAULT,
              N' (', o.type_desc COLLATE DATABASE_DEFAULT, N')'),
       CONCAT(N'demo.', d.referenced_entity_name COLLATE DATABASE_DEFAULT,
              CASE WHEN d.referenced_minor_id > 0
                   THEN CONCAT(N'.', COL_NAME(d.referenced_id, d.referenced_minor_id) COLLATE DATABASE_DEFAULT)
                   ELSE N'' END)
FROM   sys.sql_expression_dependencies d
JOIN   sys.objects o ON o.object_id = d.referencing_id
WHERE  d.referenced_id IN (OBJECT_ID(N'demo.event_types'), OBJECT_ID(N'demo.event_view_sensitivity'))
   OR (d.referenced_id = OBJECT_ID(N'demo.shifts')
       AND COL_NAME(d.referenced_id, d.referenced_minor_id) COLLATE DATABASE_DEFAULT IN (N'department', N'event_type_id'));

-- Check and default constraints on the tables themselves, and the
-- row-level security policy's predicates on them, are dropped below, so
-- they don't block.
DELETE b FROM @blockers b
WHERE  b.referencing LIKE N'%(CHECK_CONSTRAINT)'
   OR  b.referencing LIKE N'%(DEFAULT_CONSTRAINT)'
   OR  b.referencing LIKE N'%(SECURITY_POLICY)';

IF EXISTS (SELECT 1 FROM @blockers)
BEGIN
    SELECT referencing AS still_used_by, referenced FROM @blockers ORDER BY 1;
    RAISERROR(N'Stopped: the objects listed still use demo.event_types / event_view_sensitivity / shifts.department / shifts.event_type_id. Nothing was changed.', 16, 1);
    RETURN;
END
PRINT 'Preflight: nothing else uses them.';
GO

-- 1. demo.shifts.department and .event_type_id ----------------------------------
DECLARE @col SYSNAME, @sql NVARCHAR(MAX), @name SYSNAME;
DECLARE col_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'event_type_id'), (N'department')) c(name);
OPEN col_cursor;
FETCH NEXT FROM col_cursor INTO @col;
WHILE @@FETCH_STATUS = 0
BEGIN
    IF COL_LENGTH(N'demo.shifts', @col) IS NULL
        PRINT CONCAT(N'demo.shifts.', @col, N' already gone.');
    ELSE
    BEGIN
        -- Foreign keys from this column
        DECLARE fk_cursor CURSOR LOCAL FAST_FORWARD FOR
            SELECT DISTINCT fk.name
            FROM   sys.foreign_keys fk
            JOIN   sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
            WHERE  fk.parent_object_id = OBJECT_ID(N'demo.shifts')
              AND  COL_NAME(fkc.parent_object_id, fkc.parent_column_id) COLLATE DATABASE_DEFAULT = @col;
        OPEN fk_cursor;
        FETCH NEXT FROM fk_cursor INTO @name;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'ALTER TABLE demo.shifts DROP CONSTRAINT ' + QUOTENAME(@name) + N';';
            EXEC sp_executesql @sql;
            PRINT CONCAT(N'  dropped foreign key ', @name);
            FETCH NEXT FROM fk_cursor INTO @name;
        END
        CLOSE fk_cursor; DEALLOCATE fk_cursor;

        -- Default constraint
        SELECT @name = dc.name
        FROM   sys.default_constraints dc
        WHERE  dc.parent_object_id = OBJECT_ID(N'demo.shifts')
          AND  COL_NAME(dc.parent_object_id, dc.parent_column_id) = @col;
        IF @@ROWCOUNT > 0
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'ALTER TABLE demo.shifts DROP CONSTRAINT ' + QUOTENAME(@name) + N';';
            EXEC sp_executesql @sql;
            PRINT CONCAT(N'  dropped default ', @name);
        END

        -- Check constraints on this column
        DECLARE ck_cursor CURSOR LOCAL FAST_FORWARD FOR
            SELECT cc.name
            FROM   sys.check_constraints cc
            WHERE  cc.parent_object_id = OBJECT_ID(N'demo.shifts')
              AND  (COL_NAME(cc.parent_object_id, cc.parent_column_id) = @col
                    OR cc.definition COLLATE DATABASE_DEFAULT LIKE N'%[[]' + @col + N']%');
        OPEN ck_cursor;
        FETCH NEXT FROM ck_cursor INTO @name;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'ALTER TABLE demo.shifts DROP CONSTRAINT ' + QUOTENAME(@name) + N';';
            EXEC sp_executesql @sql;
            PRINT CONCAT(N'  dropped check ', @name);
            FETCH NEXT FROM ck_cursor INTO @name;
        END
        CLOSE ck_cursor; DEALLOCATE ck_cursor;

        -- Indexes that use this column (key or included)
        DECLARE ix_cursor CURSOR LOCAL FAST_FORWARD FOR
            SELECT DISTINCT i.name
            FROM   sys.indexes i
            JOIN   sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
            WHERE  i.object_id = OBJECT_ID(N'demo.shifts')
              AND  i.is_primary_key = 0
              AND  COL_NAME(ic.object_id, ic.column_id) = @col;
        OPEN ix_cursor;
        FETCH NEXT FROM ix_cursor INTO @name;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'DROP INDEX ' + QUOTENAME(@name) + N' ON demo.shifts;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(N'  dropped index ', @name);
            FETCH NEXT FROM ix_cursor INTO @name;
        END
        CLOSE ix_cursor; DEALLOCATE ix_cursor;

        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'ALTER TABLE demo.shifts DROP COLUMN ' + QUOTENAME(@col) + N';';
        EXEC sp_executesql @sql;
        PRINT CONCAT(N'demo.shifts.', @col, N' dropped.');
    END
    FETCH NEXT FROM col_cursor INTO @col;
END
CLOSE col_cursor; DEALLOCATE col_cursor;
GO

-- 2. demo.event_view_sensitivity, then demo.event_types --------------------------
DECLARE @tbl SYSNAME, @sql NVARCHAR(MAX), @name SYSNAME, @child SYSNAME,
        @policy NVARCHAR(400), @ptype NVARCHAR(60), @op NVARCHAR(60);
DECLARE tbl_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (1, N'event_view_sensitivity'), (2, N'event_types')) t(o, name) ORDER BY o;
OPEN tbl_cursor;
FETCH NEXT FROM tbl_cursor INTO @tbl;
WHILE @@FETCH_STATUS = 0
BEGIN
    IF OBJECT_ID(N'demo.' + @tbl, N'U') IS NULL
        PRINT CONCAT(N'demo.', @tbl, N' already gone.');
    ELSE
    BEGIN
        -- Foreign keys from other tables into this one
        DECLARE ref_cursor CURSOR LOCAL FAST_FORWARD FOR
            SELECT fk.name, QUOTENAME(OBJECT_SCHEMA_NAME(fk.parent_object_id) COLLATE DATABASE_DEFAULT) + N'.'
                          + QUOTENAME(OBJECT_NAME(fk.parent_object_id) COLLATE DATABASE_DEFAULT)
            FROM   sys.foreign_keys fk
            WHERE  fk.referenced_object_id = OBJECT_ID(N'demo.' + @tbl)
              AND  fk.parent_object_id <> fk.referenced_object_id;
        OPEN ref_cursor;
        FETCH NEXT FROM ref_cursor INTO @name, @child;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'ALTER TABLE ' + @child + N' DROP CONSTRAINT ' + QUOTENAME(@name) + N';';
            EXEC sp_executesql @sql;
            PRINT CONCAT(N'  dropped foreign key ', @name, N' on ', @child);
            FETCH NEXT FROM ref_cursor INTO @name, @child;
        END
        CLOSE ref_cursor; DEALLOCATE ref_cursor;

        -- Row-level security predicates on this table
        DECLARE sp_cursor CURSOR LOCAL FAST_FORWARD FOR
            SELECT QUOTENAME(OBJECT_SCHEMA_NAME(p.object_id) COLLATE DATABASE_DEFAULT) + N'.'
                       + QUOTENAME(p.name COLLATE DATABASE_DEFAULT),
                   pr.predicate_type_desc COLLATE DATABASE_DEFAULT,
                   ISNULL(pr.operation_desc COLLATE DATABASE_DEFAULT, N'')
            FROM   sys.security_predicates pr
            JOIN   sys.security_policies p ON p.object_id = pr.object_id
            WHERE  pr.target_object_id = OBJECT_ID(N'demo.' + @tbl);
        OPEN sp_cursor;
        FETCH NEXT FROM sp_cursor INTO @policy, @ptype, @op;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'ALTER SECURITY POLICY ' + @policy
                + N' DROP ' + @ptype + N' PREDICATE ON demo.' + QUOTENAME(@tbl)
                + CASE WHEN @ptype = N'BLOCK' AND @op <> N'' THEN N' ' + REPLACE(@op, N'_', N' ') ELSE N'' END + N';';
            EXEC sp_executesql @sql;
            PRINT CONCAT(N'  dropped ', @ptype, N' predicate ', @op, N' from ', @policy);
            FETCH NEXT FROM sp_cursor INTO @policy, @ptype, @op;
        END
        CLOSE sp_cursor; DEALLOCATE sp_cursor;

        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'DROP TABLE demo.' + QUOTENAME(@tbl) + N';';
        EXEC sp_executesql @sql;
        PRINT CONCAT(N'demo.', @tbl, N' dropped.');
    END
    FETCH NEXT FROM tbl_cursor INTO @tbl;
END
CLOSE tbl_cursor; DEALLOCATE tbl_cursor;
GO

-- 3. Check: what is left -----------------------------------------------------------
SELECT N'demo.event_types'             AS [object], CASE WHEN OBJECT_ID(N'demo.event_types', N'U') IS NULL THEN N'gone' ELSE N'STILL THERE' END AS [state]
UNION ALL
SELECT N'demo.event_view_sensitivity', CASE WHEN OBJECT_ID(N'demo.event_view_sensitivity', N'U') IS NULL THEN N'gone' ELSE N'STILL THERE' END
UNION ALL
SELECT N'demo.shifts.department',      CASE WHEN COL_LENGTH(N'demo.shifts', N'department') IS NULL THEN N'gone' ELSE N'STILL THERE' END
UNION ALL
SELECT N'demo.shifts.event_type_id',   CASE WHEN COL_LENGTH(N'demo.shifts', N'event_type_id') IS NULL THEN N'gone' ELSE N'STILL THERE' END;
GO

PRINT '=== demo_drop_event_types.sql complete ===';
GO
