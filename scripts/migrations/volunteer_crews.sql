-- =============================================================================
-- volunteer_crews.sql   (3.3.0 — crews by data)
-- =============================================================================
-- Crew membership becomes data, linked to each department's own crews:
--
--   volunteer_crews              one row per volunteer + crew (scheduler_categories)
--   scheduler_categories.short_label   e.g. "L&G", "D/P" — used where a crew
--                                name is too long (Conflict Grid, Scheduler pills)
--
-- Before 3.3.0 membership was six fixed BIT columns on volunteer_in
-- (crew_lots_garages, crew_signs, crew_security, crew_dropoff_pickup,
-- crew_mobile_support, crew_desk), Parking's six crews, hard-coded across the
-- app. Those columns were kept (no longer written by the app) for one release
-- and dropped in 3.8.2 (drop_legacy_seat_columns.sql); after that the seed
-- (step 3) skips itself.
--
-- Seed (first run only — while volunteer_crews is empty in that schema, so a
-- re-run never re-adds someone removed in the app): each volunteer with a
-- crew_* flag gets the crew with the matching dept_key in every department
-- they belong to (department_members) that has such a crew. Counts per crew
-- are printed; compare them with the Crew Matrix before deploying.
--
-- A department row under row-level security (rls_department). Rows go away
-- with their volunteer or their crew (ON DELETE CASCADE).
--
-- Run locally first, then production (Jake runs Azure). Safe to re-run.
-- =============================================================================
SET NOCOUNT ON;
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
    IF OBJECT_ID(QUOTENAME(@schema) + N'.volunteer_in', N'U') IS NULL
        PRINT CONCAT(@schema, ': volunteer_in missing - skipped.');
    ELSE IF OBJECT_ID(QUOTENAME(@schema) + N'.scheduler_categories', N'U') IS NULL
        PRINT CONCAT(@schema, ': scheduler_categories missing - skipped.');
    ELSE IF OBJECT_ID(QUOTENAME(@schema) + N'.department_members', N'U') IS NULL
        PRINT CONCAT(@schema, ': department_members missing - run the 3.0 migrations first.');
    ELSE
    BEGIN
        -- 1. scheduler_categories.short_label -------------------------------
        IF COL_LENGTH(QUOTENAME(@schema) + N'.scheduler_categories', N'short_label') IS NULL
        BEGIN
            SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.scheduler_categories ADD short_label NVARCHAR(12) NULL;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': scheduler_categories.short_label added.');
        END
        ELSE PRINT CONCAT(@schema, ': scheduler_categories.short_label already exists.');

        -- Parking's short labels, only where none is set yet.
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
UPDATE sc
SET    short_label = v.short_label
FROM   ' + QUOTENAME(@schema) + N'.scheduler_categories sc
JOIN   (VALUES (N''lots_and_garages'', N''L&G''), (N''signs'', N''Signs''), (N''security'', N''Sec''),
               (N''dropoff_pickup'', N''D/P''), (N''mobile_support'', N''MS''), (N''desk'', N''Desk''))
       AS v(dept_key, short_label) ON v.dept_key = sc.dept_key
WHERE  sc.short_label IS NULL;
PRINT CONCAT(''' + @schema + N': short labels set on '', @@ROWCOUNT, '' crews.'');';
        EXEC sp_executesql @sql;

        -- 2. volunteer_crews ------------------------------------------------
        IF OBJECT_ID(QUOTENAME(@schema) + N'.volunteer_crews', N'U') IS NULL
        BEGIN
            -- CAST to NVARCHAR(MAX) first so the batch is never cut at 4000 characters.
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
CREATE TABLE ' + QUOTENAME(@schema) + N'.volunteer_crews (
    volunteer_id   INT NOT NULL,
    category_id    INT NOT NULL,
    department_id  INT NOT NULL
        CONSTRAINT df_' + @schema + N'_vc_department_id DEFAULT (CAST(SESSION_CONTEXT(N''department_id'') AS INT)),
    added_by       INT NULL,
    added_at       DATETIME2(0) NOT NULL
        CONSTRAINT df_' + @schema + N'_vc_added_at DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT PK_' + @schema + N'_volunteer_crews PRIMARY KEY (volunteer_id, category_id),
    CONSTRAINT FK_' + @schema + N'_vc_volunteer FOREIGN KEY (volunteer_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.volunteer_in (id) ON DELETE CASCADE,
    CONSTRAINT FK_' + @schema + N'_vc_category FOREIGN KEY (category_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.scheduler_categories (id) ON DELETE CASCADE,
    CONSTRAINT FK_' + @schema + N'_vc_department FOREIGN KEY (department_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.departments (id)
);
CREATE INDEX IX_' + @schema + N'_vc_category ON ' + QUOTENAME(@schema) + N'.volunteer_crews (category_id);
CREATE INDEX IX_' + @schema + N'_vc_department ON ' + QUOTENAME(@schema) + N'.volunteer_crews (department_id);';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': volunteer_crews created.');
        END
        ELSE PRINT CONCAT(@schema, ': volunteer_crews already exists.');

        -- 3. Seed from the six crew_* columns (first run only) -------------
        DECLARE @existing INT;
        SET @sql = N'SELECT @n = COUNT(*) FROM ' + QUOTENAME(@schema) + N'.volunteer_crews;';
        EXEC sp_executesql @sql, N'@n INT OUTPUT', @n = @existing OUTPUT;

        IF @existing > 0
            PRINT CONCAT(@schema, ': volunteer_crews already has ', @existing, ' rows - seed skipped.');
        ELSE IF COL_LENGTH(QUOTENAME(@schema) + N'.volunteer_in', N'crew_signs') IS NULL
            PRINT CONCAT(@schema, ': old crew_* columns already dropped (3.8.2) - seed skipped.');
        ELSE
        BEGIN
            SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
INSERT INTO ' + QUOTENAME(@schema) + N'.volunteer_crews (volunteer_id, category_id, department_id)
SELECT DISTINCT v.id, sc.id, sc.department_id
FROM   ' + QUOTENAME(@schema) + N'.volunteer_in v
CROSS APPLY (VALUES
    (N''lots_and_garages'', v.crew_lots_garages),
    (N''signs'',            v.crew_signs),
    (N''security'',         v.crew_security),
    (N''dropoff_pickup'',   v.crew_dropoff_pickup),
    (N''mobile_support'',   v.crew_mobile_support),
    (N''desk'',             v.crew_desk)
) AS c(dept_key, on_crew)
JOIN   ' + QUOTENAME(@schema) + N'.department_members m ON m.volunteer_id = v.id
JOIN   ' + QUOTENAME(@schema) + N'.scheduler_categories sc
       ON sc.dept_key = c.dept_key AND sc.department_id = m.department_id
WHERE  c.on_crew = 1;
PRINT CONCAT(''' + @schema + N': volunteer_crews seeded with '', @@ROWCOUNT, '' rows.'');

-- Per-crew counts, to compare with the Crew Matrix.
SELECT ''' + @schema + N''' AS [schema], d.name AS department, sc.name AS crew, sc.dept_key,
       COUNT(vc.volunteer_id) AS members
FROM   ' + QUOTENAME(@schema) + N'.scheduler_categories sc
JOIN   ' + QUOTENAME(@schema) + N'.departments d ON d.id = sc.department_id
LEFT JOIN ' + QUOTENAME(@schema) + N'.volunteer_crews vc ON vc.category_id = sc.id
GROUP  BY d.name, sc.name, sc.dept_key, sc.sort_order
ORDER  BY d.name, sc.sort_order, sc.name;';
            EXEC sp_executesql @sql;
        END

        -- 4. Row-level security ---------------------------------------------
        IF OBJECT_ID(QUOTENAME(@schema) + N'.rls_department', N'SP') IS NULL
            PRINT CONCAT(@schema, ': rls_department missing - run department_rls.sql first.');
        ELSE IF EXISTS (SELECT 1 FROM sys.security_predicates sp
                        WHERE sp.object_id = OBJECT_ID(QUOTENAME(@schema) + N'.rls_department')
                          AND sp.target_object_id = OBJECT_ID(QUOTENAME(@schema) + N'.volunteer_crews'))
            PRINT CONCAT(@schema, ': volunteer_crews already in rls_department.');
        ELSE
        BEGIN
            SET @sql = N'ALTER SECURITY POLICY ' + QUOTENAME(@schema) + N'.rls_department' + CHAR(10)
                     + N'ADD FILTER PREDICATE ' + QUOTENAME(@schema) + N'.fn_rls_department(department_id) ON '
                     + QUOTENAME(@schema) + N'.volunteer_crews,' + CHAR(10)
                     + N'ADD BLOCK PREDICATE ' + QUOTENAME(@schema) + N'.fn_rls_department(department_id) ON '
                     + QUOTENAME(@schema) + N'.volunteer_crews AFTER INSERT,' + CHAR(10)
                     + N'ADD BLOCK PREDICATE ' + QUOTENAME(@schema) + N'.fn_rls_department(department_id) ON '
                     + QUOTENAME(@schema) + N'.volunteer_crews AFTER UPDATE;';
            EXEC sp_executesql @sql;
            PRINT CONCAT(@schema, ': volunteer_crews added to rls_department.');
        END
    END
    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== volunteer_crews.sql complete ===';
GO
