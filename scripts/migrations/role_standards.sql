-- =============================================================================
-- role_standards.sql   (3.16.0 — role standards ("ways in"), standing; TODO #9)
-- =============================================================================
-- 1. departments.standards_json — the department's standards: a JSON list of
--    ways in (see public/js/roleStandardsCore.js). NULL = anyone.
--
-- 2. crew_roles.use_department_standards (BIT, default 1) and
--    crew_roles.standards_json — a role uses the department's standards
--    unless the switch is off; then its own apply.
--
-- 2b. crew_roles.deleted_at / deleted_by — a retired role deleted from the
--    roles box but used in past years is kept for those years and marked
--    deleted (it leaves every list). Never-used roles are removed outright.
--
-- 3. volunteer_standing — one row per person and convention year:
--    volunteer_id, year, standing ('good' / 'exemplary'), source
--    ('decently' / 'manual'), set_by, set_at. Convention-wide (no
--    department, no row-level security); the app reads and writes it only
--    for Volunteer Services. A new year starts with no standing.
--
-- Nothing is seeded: each department enters its standards on Department
-- Settings → Roles.
--
-- Run locally first, then production (Jake runs Azure) BEFORE deploying
-- 3.16.0. Additive; safe to re-run.
-- =============================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

EXEC sp_set_session_context N'scope', N'system';
GO

DECLARE @schema SYSNAME, @sql NVARCHAR(MAX);
DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'dbo'), (N'demo')) s(name);
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    IF SCHEMA_ID(@schema) IS NULL
       OR OBJECT_ID(QUOTENAME(@schema) + N'.departments', N'U') IS NULL
       OR OBJECT_ID(QUOTENAME(@schema) + N'.crew_roles', N'U') IS NULL
    BEGIN
        PRINT CONCAT(@schema, ': schema, departments or crew_roles missing - skipped.');
        FETCH NEXT FROM schema_cursor INTO @schema;
        CONTINUE;
    END

    -- 1. departments.standards_json ---------------------------------------------
    IF COL_LENGTH(QUOTENAME(@schema) + N'.departments', N'standards_json') IS NULL
    BEGIN
        SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.departments ADD standards_json NVARCHAR(MAX) NULL
            CONSTRAINT ' + QUOTENAME(N'CK_' + @schema + N'_departments_standards_json') + N' CHECK (standards_json IS NULL OR ISJSON(standards_json) = 1);';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': departments.standards_json added.');
    END
    ELSE PRINT CONCAT(@schema, ': departments.standards_json already exists.');

    -- 2. crew_roles switch and standards ----------------------------------------
    IF COL_LENGTH(QUOTENAME(@schema) + N'.crew_roles', N'use_department_standards') IS NULL
    BEGIN
        SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.crew_roles ADD use_department_standards BIT NOT NULL
            CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_cr_use_department_standards') + N' DEFAULT (1);';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': crew_roles.use_department_standards added.');
    END
    ELSE PRINT CONCAT(@schema, ': crew_roles.use_department_standards already exists.');

    IF COL_LENGTH(QUOTENAME(@schema) + N'.crew_roles', N'standards_json') IS NULL
    BEGIN
        SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.crew_roles ADD standards_json NVARCHAR(MAX) NULL
            CONSTRAINT ' + QUOTENAME(N'CK_' + @schema + N'_cr_standards_json') + N' CHECK (standards_json IS NULL OR ISJSON(standards_json) = 1);';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': crew_roles.standards_json added.');
    END
    ELSE PRINT CONCAT(@schema, ': crew_roles.standards_json already exists.');

    IF COL_LENGTH(QUOTENAME(@schema) + N'.crew_roles', N'deleted_at') IS NULL
    BEGIN
        SET @sql = N'ALTER TABLE ' + QUOTENAME(@schema) + N'.crew_roles ADD deleted_at DATETIME2(0) NULL, deleted_by NVARCHAR(200) NULL;';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': crew_roles.deleted_at / deleted_by added.');
    END
    ELSE PRINT CONCAT(@schema, ': crew_roles.deleted_at already exists.');

    -- 3. volunteer_standing -----------------------------------------------------
    IF OBJECT_ID(QUOTENAME(@schema) + N'.volunteer_standing', N'U') IS NULL
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
CREATE TABLE ' + QUOTENAME(@schema) + N'.volunteer_standing (
    volunteer_id  INT           NOT NULL,
    year          INT           NOT NULL,
    standing      NVARCHAR(10)  NOT NULL,
    source        NVARCHAR(10)  NOT NULL,
    set_by        NVARCHAR(200) NULL,
    set_at        DATETIME2(0)  NOT NULL CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_vs_set_at') + N' DEFAULT SYSUTCDATETIME(),
    CONSTRAINT ' + QUOTENAME(N'PK_' + @schema + N'_volunteer_standing') + N' PRIMARY KEY (volunteer_id, year),
    CONSTRAINT ' + QUOTENAME(N'FK_' + @schema + N'_vs_volunteer') + N' FOREIGN KEY (volunteer_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.volunteer_in (id) ON DELETE CASCADE,
    CONSTRAINT ' + QUOTENAME(N'CK_' + @schema + N'_vs_standing') + N' CHECK (standing IN (N''good'', N''exemplary'')),
    CONSTRAINT ' + QUOTENAME(N'CK_' + @schema + N'_vs_source') + N' CHECK (source IN (N''decently'', N''manual''))
);';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': volunteer_standing created.');
    END
    ELSE PRINT CONCAT(@schema, ': volunteer_standing already exists.');

    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== role_standards.sql complete ===';
GO
