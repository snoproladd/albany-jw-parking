-- =============================================================================
-- checkShiftSeats.sql   (read-only)
-- =============================================================================
-- Looks for schedule data that confuses the Scheduler grid:
--   1. Shifts whose end time isn't after their start time (a backwards shift
--      draws as a collapsed block).
--   2. Shifts with the same location attached more than once, or two
--      locations with the same name (both blocks are drawn in one column, on
--      top of each other).
--   3. Every seat held by one person on one day, so a "conflict with this
--      shift" can be traced (set @firstName / @lastName / @dayLabel below).
-- Nothing is changed. Run against the local copy or Azure (-o logs\<name>.log).
-- =============================================================================
SET NOCOUNT ON;
EXEC sp_set_session_context N'scope', N'system';

DECLARE @firstName NVARCHAR(100) = N'Cody';
DECLARE @lastName  NVARCHAR(100) = N'Lowry';

PRINT '-- 1. Shifts that end at or before they start (active year)';
SELECT sc.name AS crew, cd.label AS [day], sh.id AS shift_id, sh.label AS shift,
       CONVERT(VARCHAR(5), sh.start_time, 108) AS start_time,
       CONVERT(VARCHAR(5), sh.end_time, 108)   AS end_time
FROM   dbo.shifts sh
JOIN   dbo.sessions se          ON se.id = sh.session_id
JOIN   dbo.convention_days cd   ON cd.id = se.convention_day_id
LEFT JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
WHERE  cd.year = (SELECT TOP 1 year FROM dbo.convention_years WHERE status = N'active' ORDER BY year DESC)
  AND  sh.end_time <= sh.start_time
ORDER  BY cd.convention_date, sh.start_time;

PRINT '-- 2. Shifts with a location attached twice, or two locations of the same name';
SELECT sc.name AS crew, cd.label AS [day], sh.id AS shift_id, sh.label AS shift,
       lt.name AS location, COUNT(*) AS times_attached,
       STRING_AGG(CAST(sa.id AS VARCHAR(12)), ', ') AS schedule_assignment_ids,
       STRING_AGG(CAST(sa.location_task_id AS VARCHAR(12)), ', ') AS location_task_ids
FROM   dbo.schedule_assignments sa
JOIN   dbo.shifts sh            ON sh.id = sa.shift_id
JOIN   dbo.sessions se          ON se.id = sh.session_id
JOIN   dbo.convention_days cd   ON cd.id = se.convention_day_id
JOIN   dbo.locations_tasks lt   ON lt.id = sa.location_task_id
LEFT JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
WHERE  cd.year = (SELECT TOP 1 year FROM dbo.convention_years WHERE status = N'active' ORDER BY year DESC)
GROUP  BY sc.name, cd.label, cd.convention_date, sh.id, sh.label, lt.name
HAVING COUNT(*) > 1
ORDER  BY cd.convention_date, sh.label;

PRINT '-- 3. Every seat this person holds (active year)';
SELECT cd.label AS [day], sc.name AS crew, sh.id AS shift_id, sh.label AS shift,
       CONVERT(VARCHAR(5), sh.start_time, 108) AS start_time,
       CONVERT(VARCHAR(5), sh.end_time, 108)   AS end_time,
       sa.id AS schedule_assignment_id, lt.name AS location,
       cr.name AS role, ssa.slot_index, ssa.id AS seat_row_id
FROM   dbo.shift_slot_assignments ssa
JOIN   dbo.volunteer_in v         ON v.id  = ssa.volunteer_id
JOIN   dbo.schedule_assignments sa ON sa.id = ssa.schedule_assignment_id
JOIN   dbo.shifts sh              ON sh.id = sa.shift_id
JOIN   dbo.sessions se            ON se.id = sh.session_id
JOIN   dbo.convention_days cd     ON cd.id = se.convention_day_id
LEFT JOIN dbo.locations_tasks lt  ON lt.id = sa.location_task_id
LEFT JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
LEFT JOIN dbo.crew_roles cr       ON cr.id = ssa.role_id
WHERE  v.firstName = @firstName AND v.lastName = @lastName
  AND  cd.year = (SELECT TOP 1 year FROM dbo.convention_years WHERE status = N'active' ORDER BY year DESC)
ORDER  BY cd.convention_date, sh.start_time;

PRINT '=== checkShiftSeats.sql complete ===';
