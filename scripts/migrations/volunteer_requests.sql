-- =============================================================================
-- volunteer_requests.sql   (3.15.0 — Recruits: yearly requests per department,
--                           the approval chain, and the Decently log; TODO #9)
-- =============================================================================
-- 1. volunteer_requests — one row per person, department and convention year:
--      volunteer_id, department_id, year, source, status, answer,
--      status_at, status_by, note, created_at.
--    Unique (volunteer_id, department_id, year). Row-level security
--    (rls_department, filter + block). A person becomes an active member of
--    a department for a year only when the department confirms the request.
--
-- 2. decently_runs / decently_run_people — a permanent log of every Decently
--    export and import (who ran it, the file, counts, and each person with
--    their details as sent or read and the outcome). Row-level security.
--
-- 3. convention_settings: recruits.first_year = 2027 (from that year the
--    chain decides who is active; earlier years keep the old Decently
--    behaviour). Needs account_switches.sql (3.14.0) for the table.
--
-- 4. Permissions: department.approveVolunteers to every position and
--    individual grant holding department.manage; departments.approveVolunteers
--    to those holding departments.runDecentlyForAll.
--
-- Run locally first, then production (Jake runs Azure) BEFORE deploying
-- 3.15.0. Safe to re-run.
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
    IF SCHEMA_ID(@schema) IS NULL OR OBJECT_ID(QUOTENAME(@schema) + N'.departments', N'U') IS NULL
    BEGIN
        PRINT CONCAT(@schema, ': schema or departments missing - skipped.');
        FETCH NEXT FROM schema_cursor INTO @schema;
        CONTINUE;
    END

    -- 1. volunteer_requests ----------------------------------------------------
    IF OBJECT_ID(QUOTENAME(@schema) + N'.volunteer_requests', N'U') IS NULL
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
CREATE TABLE ' + QUOTENAME(@schema) + N'.volunteer_requests (
    id             INT IDENTITY(1,1) NOT NULL,
    volunteer_id   INT            NOT NULL,
    department_id  INT            NOT NULL,
    year           INT            NOT NULL,
    source         NVARCHAR(20)   NOT NULL,
    status         NVARCHAR(30)   NOT NULL CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_vr_status') + N' DEFAULT (N''requested''),
    answer         NVARCHAR(10)   NULL,
    status_at      DATETIME2(0)   NOT NULL CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_vr_status_at') + N' DEFAULT SYSUTCDATETIME(),
    status_by      NVARCHAR(200)  NULL,
    note           NVARCHAR(400)  NULL,
    created_at     DATETIME2(0)   NOT NULL CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_vr_created_at') + N' DEFAULT SYSUTCDATETIME(),
    CONSTRAINT ' + QUOTENAME(N'PK_' + @schema + N'_volunteer_requests') + N' PRIMARY KEY (id),
    CONSTRAINT ' + QUOTENAME(N'UQ_' + @schema + N'_vr_person_dept_year') + N' UNIQUE (volunteer_id, department_id, year),
    CONSTRAINT ' + QUOTENAME(N'FK_' + @schema + N'_vr_volunteer') + N' FOREIGN KEY (volunteer_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.volunteer_in (id) ON DELETE CASCADE,
    CONSTRAINT ' + QUOTENAME(N'FK_' + @schema + N'_vr_department') + N' FOREIGN KEY (department_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.departments (id),
    CONSTRAINT ' + QUOTENAME(N'CK_' + @schema + N'_vr_source') + N' CHECK (source IN
        (N''link'', N''question'', N''invite_yes'', N''invite_maybe'', N''reinvite'', N''ask'', N''decently'', N''manual'')),
    CONSTRAINT ' + QUOTENAME(N'CK_' + @schema + N'_vr_status') + N' CHECK (status IN
        (N''requested'', N''department_ok'', N''sent_to_congregation'', N''congregation_ok'',
         N''convention_ok'', N''confirmed'',
         N''denied_department'', N''denied_convention'', N''denied_congregation'', N''denied_final'')),
    CONSTRAINT ' + QUOTENAME(N'CK_' + @schema + N'_vr_answer') + N' CHECK (answer IS NULL OR answer IN (N''yes'', N''maybe'', N''no''))
);
CREATE INDEX ' + QUOTENAME(N'IX_' + @schema + N'_vr_dept_year_status') + N'
    ON ' + QUOTENAME(@schema) + N'.volunteer_requests (department_id, year, status) INCLUDE (volunteer_id);';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': volunteer_requests created.');
    END
    ELSE
        PRINT CONCAT(@schema, ': volunteer_requests already there.');

    -- 2. decently_runs / decently_run_people --------------------------------
    IF OBJECT_ID(QUOTENAME(@schema) + N'.decently_runs', N'U') IS NULL
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
CREATE TABLE ' + QUOTENAME(@schema) + N'.decently_runs (
    id                  INT IDENTITY(1,1) NOT NULL,
    department_id       INT            NOT NULL,
    year                INT            NOT NULL,
    kind                NVARCHAR(10)   NOT NULL,
    run_at              DATETIME2(0)   NOT NULL CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_dr_run_at') + N' DEFAULT SYSUTCDATETIME(),
    run_by              NVARCHAR(200)  NULL,
    file_name           NVARCHAR(260)  NULL,
    sent_count          INT            NOT NULL CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_dr_sent') + N' DEFAULT (0),
    approved_count      INT            NOT NULL CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_dr_approved') + N' DEFAULT (0),
    not_approved_count  INT            NOT NULL CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_dr_not_approved') + N' DEFAULT (0),
    not_in_app_count    INT            NOT NULL CONSTRAINT ' + QUOTENAME(N'DF_' + @schema + N'_dr_not_in_app') + N' DEFAULT (0),
    CONSTRAINT ' + QUOTENAME(N'PK_' + @schema + N'_decently_runs') + N' PRIMARY KEY (id),
    CONSTRAINT ' + QUOTENAME(N'FK_' + @schema + N'_dr_department') + N' FOREIGN KEY (department_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.departments (id),
    CONSTRAINT ' + QUOTENAME(N'CK_' + @schema + N'_dr_kind') + N' CHECK (kind IN (N''export'', N''import''))
);
CREATE INDEX ' + QUOTENAME(N'IX_' + @schema + N'_dr_dept_year') + N'
    ON ' + QUOTENAME(@schema) + N'.decently_runs (department_id, year, run_at);

CREATE TABLE ' + QUOTENAME(@schema) + N'.decently_run_people (
    id             INT IDENTITY(1,1) NOT NULL,
    run_id         INT            NOT NULL,
    department_id  INT            NOT NULL,
    volunteer_id   INT            NULL,
    first_name     NVARCHAR(100)  NULL,
    last_name      NVARCHAR(100)  NULL,
    email          NVARCHAR(255)  NULL,
    phone          NVARCHAR(30)   NULL,
    congregation   NVARCHAR(255)  NULL,
    outcome        NVARCHAR(20)   NOT NULL,
    CONSTRAINT ' + QUOTENAME(N'PK_' + @schema + N'_decently_run_people') + N' PRIMARY KEY (id),
    CONSTRAINT ' + QUOTENAME(N'FK_' + @schema + N'_drp_run') + N' FOREIGN KEY (run_id)
        REFERENCES ' + QUOTENAME(@schema) + N'.decently_runs (id) ON DELETE CASCADE,
    CONSTRAINT ' + QUOTENAME(N'CK_' + @schema + N'_drp_outcome') + N' CHECK (outcome IN
        (N''sent'', N''approved'', N''not_approved'', N''not_in_app''))
);
CREATE INDEX ' + QUOTENAME(N'IX_' + @schema + N'_drp_run') + N'
    ON ' + QUOTENAME(@schema) + N'.decently_run_people (run_id) INCLUDE (volunteer_id, outcome);';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': decently_runs and decently_run_people created.');
    END
    ELSE
        PRINT CONCAT(@schema, ': decently_runs already there.');

    -- Row-level security for the three tables --------------------------------
    IF OBJECT_ID(QUOTENAME(@schema) + N'.rls_department', N'SP') IS NULL
        PRINT CONCAT(@schema, ': rls_department missing - security not added.');
    ELSE
    BEGIN
        DECLARE @t SYSNAME;
        DECLARE t_cursor CURSOR LOCAL FAST_FORWARD FOR
            SELECT name FROM (VALUES (N'volunteer_requests'), (N'decently_runs'), (N'decently_run_people')) x(name);
        OPEN t_cursor;
        FETCH NEXT FROM t_cursor INTO @t;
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
            FETCH NEXT FROM t_cursor INTO @t;
        END
        CLOSE t_cursor;
        DEALLOCATE t_cursor;
    END

    -- 3. recruits.first_year ---------------------------------------------------
    IF OBJECT_ID(QUOTENAME(@schema) + N'.convention_settings', N'U') IS NULL
        PRINT CONCAT(@schema, ': convention_settings missing - run account_switches.sql first.');
    ELSE
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
IF NOT EXISTS (SELECT 1 FROM ' + QUOTENAME(@schema) + N'.convention_settings WHERE setting_key = N''recruits.first_year'')
BEGIN
    INSERT INTO ' + QUOTENAME(@schema) + N'.convention_settings (setting_key, setting_value) VALUES (N''recruits.first_year'', N''2027'');
    PRINT ''' + @schema + N': recruits.first_year seeded (2027).'';
END
ELSE
    PRINT ''' + @schema + N': recruits.first_year already set - left as it is.'';';
        EXEC sp_executesql @sql;
    END

    -- 4. Permissions -----------------------------------------------------------
    IF OBJECT_ID(QUOTENAME(@schema) + N'.position_permissions', N'U') IS NULL
        PRINT CONCAT(@schema, ': position_permissions missing - grants skipped.');
    ELSE
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
DECLARE @map TABLE (from_key NVARCHAR(64), to_key NVARCHAR(64));
INSERT INTO @map VALUES (N''department.manage'', N''department.approveVolunteers''),
                        (N''departments.runDecentlyForAll'', N''departments.approveVolunteers'');
DECLARE @n INT;

INSERT INTO ' + QUOTENAME(@schema) + N'.position_permissions (position_id, department_id, permission_key)
SELECT pp.position_id, pp.department_id, m.to_key
FROM   ' + QUOTENAME(@schema) + N'.position_permissions pp
JOIN   @map m ON m.from_key = pp.permission_key
WHERE  NOT EXISTS (SELECT 1 FROM ' + QUOTENAME(@schema) + N'.position_permissions x
                   WHERE x.position_id = pp.position_id AND x.permission_key = m.to_key);
SET @n = @@ROWCOUNT;
PRINT CONCAT(''' + @schema + N': position grants added: '', @n);';
        IF OBJECT_ID(QUOTENAME(@schema) + N'.member_permissions', N'U') IS NOT NULL
            SET @sql = @sql + N'
INSERT INTO ' + QUOTENAME(@schema) + N'.member_permissions
       (volunteer_id, department_id, permission_key, granted_by_id, granted_by, expires_at, note)
SELECT mp.volunteer_id, mp.department_id, m.to_key, mp.granted_by_id, mp.granted_by,
       mp.expires_at, CONCAT(N''3.15.0: copied from '', m.from_key)
FROM   ' + QUOTENAME(@schema) + N'.member_permissions mp
JOIN   @map m ON m.from_key = mp.permission_key
WHERE  NOT EXISTS (SELECT 1 FROM ' + QUOTENAME(@schema) + N'.member_permissions x
                   WHERE x.volunteer_id = mp.volunteer_id AND x.department_id = mp.department_id
                     AND x.permission_key = m.to_key);
SET @n = @@ROWCOUNT;
PRINT CONCAT(''' + @schema + N': individual grants added: '', @n);';
        SET @sql = @sql + N'
SELECT ''' + @schema + N''' AS [schema], d.name AS department, p.name AS position, pp.permission_key
FROM   ' + QUOTENAME(@schema) + N'.position_permissions pp
JOIN   ' + QUOTENAME(@schema) + N'.positions p   ON p.id = pp.position_id
JOIN   ' + QUOTENAME(@schema) + N'.departments d ON d.id = pp.department_id
WHERE  pp.permission_key IN (N''department.approveVolunteers'', N''departments.approveVolunteers'')
ORDER  BY d.id, pp.permission_key, p.sort_order, p.name;';
        EXEC sp_executesql @sql;
    END

    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== volunteer_requests.sql complete ===';
GO
