-- =============================================================================
-- oversight_todos.sql   (3.34.0 - the To-Do List)
-- =============================================================================
-- 1. oversight_todos       what a department's oversight has to do in a
--                          convention year
--    oversight_todo_notes  the running notes on each
--    Both have row-level security (rls_department, filter + block).
--
-- 2. Permissions, for positions:
--      todos.view     to every position holding lessons.viewAll (Overseer and up)
--      todos.manage   to every position holding positions.assign (Assistant
--                     Admin and up), with todos.view
--    The last result lists who holds them: check it.
--
-- Names are kept beside the ids: a convention admin who isn't in the
-- department can't be looked up from inside it.
--
-- Run BEFORE deploying 3.34.0 (local first, then the server; back up first).
-- Only adds; the version before it ignores all of this. Safe to re-run.
-- Run sqlcmd with -I (quoted identifiers) and -b (stop on an error).
-- =============================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

EXEC sp_set_session_context N'scope', N'system';
GO

DECLARE @schema SYSNAME, @s NVARCHAR(300), @sql NVARCHAR(MAX), @t SYSNAME;
DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'dbo'), (N'demo')) s(name);
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @s = QUOTENAME(@schema);
    IF SCHEMA_ID(@schema) IS NULL OR OBJECT_ID(@s + N'.departments', N'U') IS NULL
    BEGIN
        PRINT CONCAT(@schema, ': schema or departments missing - skipped.');
        FETCH NEXT FROM schema_cursor INTO @schema;
        CONTINUE;
    END

    -- 1. Tables -----------------------------------------------------------------
    IF OBJECT_ID(@s + N'.oversight_todos', N'U') IS NULL
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
CREATE TABLE ' + @s + N'.oversight_todos (
    id               INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_' + @schema + N'_oversight_todos PRIMARY KEY,
    department_id    INT            NOT NULL
        CONSTRAINT df_' + @schema + N'_ot_department_id DEFAULT (CAST(SESSION_CONTEXT(N''department_id'') AS INT)),
    year             INT            NOT NULL,
    title            NVARCHAR(200)  NOT NULL,
    details          NVARCHAR(2000) NULL,
    due_date         DATE           NULL,
    repeat_yearly    BIT            NOT NULL CONSTRAINT df_' + @schema + N'_ot_repeat DEFAULT (0),
    assigned_to      INT            NULL,
    assigned_name    NVARCHAR(200)  NULL,
    done_at          DATETIME2(0)   NULL,
    done_by_name     NVARCHAR(200)  NULL,
    lesson_id        INT            NULL,   -- the lesson it became, if any
    carried_from     INT            NULL,   -- last year''s item it came from
    created_by       INT            NULL,
    created_by_name  NVARCHAR(200)  NULL,
    created_at       DATETIME2(0)   NOT NULL CONSTRAINT df_' + @schema + N'_ot_created DEFAULT (SYSUTCDATETIME()),
    updated_at       DATETIME2(0)   NULL,
    CONSTRAINT FK_' + @schema + N'_ot_department FOREIGN KEY (department_id) REFERENCES ' + @s + N'.departments (id),
    CONSTRAINT FK_' + @schema + N'_ot_assigned   FOREIGN KEY (assigned_to)   REFERENCES ' + @s + N'.volunteer_in (id) ON DELETE SET NULL
);
CREATE INDEX IX_' + @schema + N'_ot_dept_year ON ' + @s + N'.oversight_todos (department_id, year);
CREATE UNIQUE INDEX UQ_' + @schema + N'_ot_carried_from ON ' + @s + N'.oversight_todos (carried_from) WHERE carried_from IS NOT NULL;';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': oversight_todos created.');
    END
    ELSE PRINT CONCAT(@schema, ': oversight_todos already there.');

    IF OBJECT_ID(@s + N'.oversight_todo_notes', N'U') IS NULL
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
CREATE TABLE ' + @s + N'.oversight_todo_notes (
    id               INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_' + @schema + N'_oversight_todo_notes PRIMARY KEY,
    todo_id          INT            NOT NULL,
    department_id    INT            NOT NULL
        CONSTRAINT df_' + @schema + N'_otn_department_id DEFAULT (CAST(SESSION_CONTEXT(N''department_id'') AS INT)),
    note             NVARCHAR(1000) NOT NULL,
    created_by_name  NVARCHAR(200)  NULL,
    created_at       DATETIME2(0)   NOT NULL CONSTRAINT df_' + @schema + N'_otn_created DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_' + @schema + N'_otn_todo       FOREIGN KEY (todo_id)       REFERENCES ' + @s + N'.oversight_todos (id) ON DELETE CASCADE,
    CONSTRAINT FK_' + @schema + N'_otn_department FOREIGN KEY (department_id) REFERENCES ' + @s + N'.departments (id)
);
CREATE INDEX IX_' + @schema + N'_otn_todo ON ' + @s + N'.oversight_todo_notes (todo_id);';
        EXEC sp_executesql @sql;
        PRINT CONCAT(@schema, ': oversight_todo_notes created.');
    END
    ELSE PRINT CONCAT(@schema, ': oversight_todo_notes already there.');

    -- Row-level security ----------------------------------------------------------
    IF OBJECT_ID(@s + N'.rls_department', N'SP') IS NULL
        PRINT CONCAT(@schema, ': rls_department missing - security not added.');
    ELSE
    BEGIN
        DECLARE t_cursor CURSOR LOCAL FAST_FORWARD FOR
            SELECT name FROM (VALUES (N'oversight_todos'), (N'oversight_todo_notes')) x(name);
        OPEN t_cursor;
        FETCH NEXT FROM t_cursor INTO @t;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            IF EXISTS (SELECT 1 FROM sys.security_predicates sp
                       WHERE sp.object_id = OBJECT_ID(@s + N'.rls_department')
                         AND sp.target_object_id = OBJECT_ID(@s + N'.' + QUOTENAME(@t)))
                PRINT CONCAT(@schema, ': ', @t, ' already in rls_department.');
            ELSE
            BEGIN
                SET @sql = N'ALTER SECURITY POLICY ' + @s + N'.rls_department' + CHAR(10)
                         + N'ADD FILTER PREDICATE ' + @s + N'.fn_rls_department(department_id) ON '
                         + @s + N'.' + QUOTENAME(@t) + N',' + CHAR(10)
                         + N'ADD BLOCK PREDICATE ' + @s + N'.fn_rls_department(department_id) ON '
                         + @s + N'.' + QUOTENAME(@t) + N' AFTER INSERT,' + CHAR(10)
                         + N'ADD BLOCK PREDICATE ' + @s + N'.fn_rls_department(department_id) ON '
                         + @s + N'.' + QUOTENAME(@t) + N' AFTER UPDATE;';
                EXEC sp_executesql @sql;
                PRINT CONCAT(@schema, ': ', @t, ' added to rls_department.');
            END
            FETCH NEXT FROM t_cursor INTO @t;
        END
        CLOSE t_cursor;
        DEALLOCATE t_cursor;
    END

    -- 2. Permissions ----------------------------------------------------------------
    IF OBJECT_ID(@s + N'.position_permissions', N'U') IS NULL
        PRINT CONCAT(@schema, ': position_permissions missing - grants skipped.');
    ELSE
    BEGIN
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
INSERT INTO ' + @s + N'.position_permissions (position_id, department_id, permission_key)
SELECT DISTINCT pp.position_id, pp.department_id, m.to_key
FROM   ' + @s + N'.position_permissions pp
JOIN   (VALUES (N''lessons.viewAll'', N''todos.view''),
               (N''positions.assign'', N''todos.view''),
               (N''positions.assign'', N''todos.manage'')) m(from_key, to_key)
       ON m.from_key = pp.permission_key COLLATE DATABASE_DEFAULT
WHERE  NOT EXISTS (SELECT 1 FROM ' + @s + N'.position_permissions x
                   WHERE x.position_id = pp.position_id
                     AND x.permission_key COLLATE DATABASE_DEFAULT = m.to_key);
PRINT CONCAT(''' + @schema + N': position grants added: '', @@ROWCOUNT);

SELECT ''' + @schema + N''' AS [schema], d.name AS department, p.name AS position, pp.permission_key
FROM   ' + @s + N'.position_permissions pp
JOIN   ' + @s + N'.positions p   ON p.id = pp.position_id
JOIN   ' + @s + N'.departments d ON d.id = pp.department_id
WHERE  pp.permission_key IN (N''todos.view'', N''todos.manage'')
ORDER  BY d.id, pp.permission_key DESC, p.sort_order, p.name;';
        EXEC sp_executesql @sql;
    END

    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO

PRINT '=== oversight_todos.sql complete ===';
GO
