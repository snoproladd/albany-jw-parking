-- =============================================================================
-- clearParkingRoles.sql   (2026-12-04, one-off, before the 2027 rollover)
-- =============================================================================
-- Jake: "let's clear roles for Parking too, I can recreate". The app sets up
-- no roles any more; Parking sets its own on Department Settings → Roles.
--
-- Live schema (dbo) only, Parking only (departments.slug = 'parking'); the
-- demo schema keeps its sample roles.
--   - Roles never used anywhere (no seats, nobody placed, no published
--     schedule) are deleted (their crew duties texts go with them).
--   - Roles used in 2026 are retired and marked deleted (deleted_at): they
--     leave every list, the rollover doesn't copy their seats, and 2026's
--     schedule keeps showing who sat where.
--
-- After the rollover: recreate the roles, then enter each location's seats in
-- Timelines.
--
-- Run on the rollover test copy first, then local, then production (Jake runs
-- Azure). Safe to re-run (a second run finds nothing to do).
-- =============================================================================
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

EXEC sp_set_session_context N'scope', N'system';
GO

DECLARE @dept INT = (SELECT id FROM dbo.departments WHERE slug = N'parking');
IF @dept IS NULL
BEGIN
    RAISERROR('No department with slug parking - nothing done.', 16, 1);
    RETURN;
END

DECLARE @roles TABLE (id INT PRIMARY KEY, name NVARCHAR(60), crew NVARCHAR(100), used BIT);
INSERT INTO @roles (id, name, crew, used)
SELECT r.id, r.name, ISNULL(sc.name, N'(department-wide)'),
       CASE WHEN EXISTS (SELECT 1 FROM dbo.shift_role_slots x WHERE x.role_id = r.id)
              OR EXISTS (SELECT 1 FROM dbo.shift_slot_assignments x WHERE x.role_id = r.id)
              OR EXISTS (SELECT 1 FROM dbo.schedule_publish_snapshots x WHERE x.role_id = r.id)
            THEN 1 ELSE 0 END
FROM dbo.crew_roles r
LEFT JOIN dbo.scheduler_categories sc ON sc.id = r.category_id
WHERE r.department_id = @dept AND r.deleted_at IS NULL;

SELECT crew, name, CASE WHEN used = 1 THEN 'kept for 2026 (hidden)' ELSE 'deleted' END AS action
FROM @roles ORDER BY crew, name;

DECLARE @hidden INT, @deleted INT;
BEGIN TRANSACTION;
    UPDATE r SET r.active = 0, r.deleted_at = SYSUTCDATETIME(), r.deleted_by = N'clearParkingRoles.sql 2026-12-04'
    FROM dbo.crew_roles r JOIN @roles t ON t.id = r.id
    WHERE t.used = 1;
    SET @hidden = @@ROWCOUNT;

    DELETE r FROM dbo.crew_roles r JOIN @roles t ON t.id = r.id
    WHERE t.used = 0;
    SET @deleted = @@ROWCOUNT;
COMMIT TRANSACTION;

PRINT CONCAT('Parking (department ', @dept, '): ', @deleted, ' unused role(s) deleted, ', @hidden, ' used role(s) hidden (kept for 2026).');
DECLARE @left INT = (SELECT COUNT(*) FROM dbo.crew_roles WHERE department_id = @dept AND deleted_at IS NULL);
PRINT CONCAT('Parking roles left in the lists: ', @left, ' (expect 0).');
GO

PRINT '=== clearParkingRoles.sql complete ===';
GO
