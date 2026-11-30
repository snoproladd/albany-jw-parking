-- =============================================================================
-- slot_assignment_cleanup.sql   (3.1.0, TODO #11)
-- =============================================================================
-- Cleans up Scheduler slot assignments (shift_slot_assignments) that the
-- Scheduler grid no longer draws, then stops duplicates coming back.
--
-- The grid draws, for each location on a shift (schedule_assignments row):
--   Keyman slot 0           when the shift has a Keyman (shifts.has_keyman)
--   Keyman Asst. slot 0     when it has a Keyman Assistant (has_keyman_asst)
--   volunteer slots 0..n-1  where n = max(0, COALESCE(NULLIF(vol_max, 0),
--                           volunteer_need, 0) - Keyman - Keyman Assistant)
-- (public/js/schedulerDomActions.js _appendDropzones; the same rule is in
-- lib/dbSync.js slotCapacitySql()). Rows outside that, or a person placed
-- twice on one location, show as "_loadDayAssignments: no DZ found" and
-- still count for alerts and reports.
--
-- Steps, per schema, in one transaction:
--   1. A person placed more than once on one location keeps one place
--      (Keyman, then Keyman Assistant, then their lowest volunteer slot);
--      the other rows are removed.
--   2. Rows the grid doesn't draw (volunteer slots past the limit, Keyman /
--      Keyman Assistant slots the shift no longer has, a second person in
--      one slot, unknown slot types) move into the location's empty
--      volunteer slots, lowest first. Anyone left over goes back to the
--      Scheduler pool (row removed).
--   3. Unique index uq_ssa_assignment_volunteer (schedule_assignment_id,
--      volunteer_id): one place per person per location. uq_ssa_slot
--      (one person per slot) already exists; created here if missing.
--
-- Prints counts and lists every person moved or returned to the pool, so
-- they can be re-placed. Covers every convention year.
--
-- Run locally first, then production (Jake runs Azure). Safe to re-run: a
-- second run changes nothing.
-- =============================================================================
SET NOCOUNT ON;
GO

-- Admin session: see and write every department's rows.
EXEC sp_set_session_context N'scope', N'system';
GO

DECLARE @schema SYSNAME, @sql NVARCHAR(MAX), @dupes INT, @moved INT, @returned INT;
DECLARE schema_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT name FROM (VALUES (N'dbo'), (N'demo')) s(name);
OPEN schema_cursor;
FETCH NEXT FROM schema_cursor INTO @schema;
WHILE @@FETCH_STATUS = 0
BEGIN
    IF OBJECT_ID(QUOTENAME(@schema) + N'.shift_slot_assignments', N'U') IS NULL
    BEGIN
        PRINT CONCAT(@schema, ': no shift_slot_assignments table - skipped.');
    END
    ELSE
    BEGIN
        -- CAST to NVARCHAR(MAX) first: joining plain N'...' pieces caps the
        -- result at 4000 characters and silently cuts the batch off.
        SET @sql = CAST(N'' AS NVARCHAR(MAX)) + N'
SET XACT_ABORT ON;
BEGIN TRANSACTION;

DECLARE @report TABLE (
    slot_id INT, volunteer_id INT, schedule_assignment_id INT, convention_day_id INT,
    action NVARCHAR(30), from_type NVARCHAR(20), from_index INT, to_index INT NULL);

-- Volunteer slots each location draws (see header).
DECLARE @cap TABLE (sa_id INT PRIMARY KEY, cap INT, km INT, ka INT);
INSERT INTO @cap (sa_id, cap, km, ka)
SELECT sa.id,
       CASE WHEN x.c < 0 THEN 0 ELSE x.c END,
       x.km, x.ka
FROM   ' + QUOTENAME(@schema) + N'.schedule_assignments sa
JOIN   ' + QUOTENAME(@schema) + N'.shifts sh ON sh.id = sa.shift_id
CROSS APPLY (SELECT ISNULL(CAST(sh.has_keyman AS INT), 0)      AS km,
                    ISNULL(CAST(sh.has_keyman_asst AS INT), 0) AS ka) k
CROSS APPLY (SELECT COALESCE(NULLIF(sa.vol_max, 0), sa.volunteer_need, 0) - k.km - k.ka AS c,
                    k.km, k.ka) x;

-- 1. One place per person per location.
WITH ranked AS (
    SELECT ssa.id, ssa.volunteer_id, ssa.schedule_assignment_id, ssa.convention_day_id,
           ssa.slot_type, ssa.slot_index,
           ROW_NUMBER() OVER (PARTITION BY ssa.schedule_assignment_id, ssa.volunteer_id
                              ORDER BY CASE ssa.slot_type WHEN N''keyman'' THEN 0
                                                          WHEN N''keyman_asst'' THEN 1
                                                          ELSE 2 END,
                                       ssa.slot_index, ssa.id) AS rn
    FROM ' + QUOTENAME(@schema) + N'.shift_slot_assignments ssa)
DELETE FROM ranked
OUTPUT deleted.id, deleted.volunteer_id, deleted.schedule_assignment_id, deleted.convention_day_id,
       N''duplicate removed'', deleted.slot_type, deleted.slot_index, NULL
INTO @report
WHERE rn > 1;

-- 2. Rows the grid does not draw, numbered per location.
DECLARE @need TABLE (id INT PRIMARY KEY, sa_id INT, ord INT);
INSERT INTO @need (id, sa_id, ord)
SELECT q.id, q.schedule_assignment_id,
       ROW_NUMBER() OVER (PARTITION BY q.schedule_assignment_id
                          ORDER BY CASE q.slot_type WHEN N''volunteer'' THEN 1 ELSE 0 END,
                                   q.slot_index, q.id)
FROM (
    SELECT ssa.id, ssa.schedule_assignment_id, ssa.slot_type, ssa.slot_index, c.cap, c.km, c.ka,
           ROW_NUMBER() OVER (PARTITION BY ssa.schedule_assignment_id, ssa.slot_type, ssa.slot_index
                              ORDER BY ssa.id) AS occ
    FROM ' + QUOTENAME(@schema) + N'.shift_slot_assignments ssa
    JOIN @cap c ON c.sa_id = ssa.schedule_assignment_id) q
WHERE q.occ > 1
   OR (q.slot_type = N''volunteer''   AND (q.slot_index < 0 OR q.slot_index >= q.cap))
   OR (q.slot_type = N''keyman''      AND (q.km = 0 OR q.slot_index <> 0))
   OR (q.slot_type = N''keyman_asst'' AND (q.ka = 0 OR q.slot_index <> 0))
   OR q.slot_type NOT IN (N''volunteer'', N''keyman'', N''keyman_asst'');

-- Empty volunteer slots on those locations, numbered per location.
DECLARE @maxCap INT = (SELECT ISNULL(MAX(c.cap), 0) FROM @cap c WHERE c.sa_id IN (SELECT sa_id FROM @need));
DECLARE @free TABLE (sa_id INT, slot_index INT, ord INT, PRIMARY KEY (sa_id, ord));
WITH n AS (
    SELECT TOP (@maxCap) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) - 1 AS i
    FROM sys.all_columns)
INSERT INTO @free (sa_id, slot_index, ord)
SELECT c.sa_id, n.i, ROW_NUMBER() OVER (PARTITION BY c.sa_id ORDER BY n.i)
FROM   @cap c
JOIN   n ON n.i < c.cap
WHERE  c.sa_id IN (SELECT sa_id FROM @need)
  AND  NOT EXISTS (SELECT 1
                   FROM ' + QUOTENAME(@schema) + N'.shift_slot_assignments ssa
                   WHERE ssa.schedule_assignment_id = c.sa_id
                     AND ssa.slot_type = N''volunteer''
                     AND ssa.slot_index = n.i
                     AND ssa.id NOT IN (SELECT id FROM @need));

-- Move into an empty slot where there is one.
WITH mv AS (
    SELECT ssa.id, ssa.volunteer_id, ssa.schedule_assignment_id, ssa.convention_day_id,
           ssa.slot_type, ssa.slot_index, f.slot_index AS new_index
    FROM   ' + QUOTENAME(@schema) + N'.shift_slot_assignments ssa
    JOIN   @need nd ON nd.id = ssa.id
    JOIN   @free f  ON f.sa_id = nd.sa_id AND f.ord = nd.ord)
UPDATE mv
SET    slot_type = N''volunteer'', slot_index = new_index
OUTPUT inserted.id, inserted.volunteer_id, inserted.schedule_assignment_id, inserted.convention_day_id,
       N''moved'', deleted.slot_type, deleted.slot_index, inserted.slot_index
INTO   @report;

-- Anyone left over goes back to the pool.
WITH gone AS (
    SELECT ssa.id, ssa.volunteer_id, ssa.schedule_assignment_id, ssa.convention_day_id,
           ssa.slot_type, ssa.slot_index
    FROM   ' + QUOTENAME(@schema) + N'.shift_slot_assignments ssa
    WHERE  ssa.id IN (SELECT nd.id FROM @need nd
                      WHERE NOT EXISTS (SELECT 1 FROM @free f
                                        WHERE f.sa_id = nd.sa_id AND f.ord = nd.ord)))
DELETE FROM gone
OUTPUT deleted.id, deleted.volunteer_id, deleted.schedule_assignment_id, deleted.convention_day_id,
       N''returned to pool'', deleted.slot_type, deleted.slot_index, NULL
INTO   @report;

-- 3. Keep it that way.
IF NOT EXISTS (SELECT 1 FROM sys.indexes
               WHERE object_id = OBJECT_ID(N''' + QUOTENAME(@schema) + N'.shift_slot_assignments'')
                 AND name = N''uq_ssa_assignment_volunteer'')
    CREATE UNIQUE NONCLUSTERED INDEX uq_ssa_assignment_volunteer
        ON ' + QUOTENAME(@schema) + N'.shift_slot_assignments (schedule_assignment_id, volunteer_id);

IF NOT EXISTS (SELECT 1 FROM sys.indexes
               WHERE object_id = OBJECT_ID(N''' + QUOTENAME(@schema) + N'.shift_slot_assignments'')
                 AND name = N''uq_ssa_slot'')
    CREATE UNIQUE NONCLUSTERED INDEX uq_ssa_slot
        ON ' + QUOTENAME(@schema) + N'.shift_slot_assignments (schedule_assignment_id, slot_type, slot_index);

COMMIT TRANSACTION;

SELECT @dupesOut    = COUNT(CASE WHEN action = N''duplicate removed'' THEN 1 END),
       @movedOut    = COUNT(CASE WHEN action = N''moved'' THEN 1 END),
       @returnedOut = COUNT(CASE WHEN action = N''returned to pool'' THEN 1 END)
FROM   @report;

-- Who was affected (re-place anyone returned to the pool).
SELECT r.action, cd.label AS day, sh.label AS shift, lt.name AS location,
       CONCAT(v.firstName, N'' '', v.lastName) AS volunteer, r.volunteer_id,
       r.from_type, r.from_index, r.to_index
FROM   @report r
LEFT JOIN ' + QUOTENAME(@schema) + N'.convention_days cd ON cd.id = r.convention_day_id
LEFT JOIN ' + QUOTENAME(@schema) + N'.schedule_assignments sa ON sa.id = r.schedule_assignment_id
LEFT JOIN ' + QUOTENAME(@schema) + N'.shifts sh ON sh.id = sa.shift_id
LEFT JOIN ' + QUOTENAME(@schema) + N'.locations_tasks lt ON lt.id = sa.location_task_id
LEFT JOIN ' + QUOTENAME(@schema) + N'.volunteer_in v ON v.id = r.volunteer_id
ORDER BY cd.convention_date, sh.start_time, lt.name, r.action;';
        EXEC sp_executesql @sql,
             N'@dupesOut INT OUTPUT, @movedOut INT OUTPUT, @returnedOut INT OUTPUT',
             @dupesOut = @dupes OUTPUT, @movedOut = @moved OUTPUT, @returnedOut = @returned OUTPUT;
        PRINT CONCAT(@schema, ': ', @dupes, ' duplicate place(s) removed, ', @moved,
                     ' moved into an empty slot, ', @returned, ' returned to the pool.');
    END

    FETCH NEXT FROM schema_cursor INTO @schema;
END
CLOSE schema_cursor;
DEALLOCATE schema_cursor;
GO
