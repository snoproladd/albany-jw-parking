-- =============================================================================
-- createTestStandardVolunteer.sql   (3.14.0 testing — LOCAL ONLY)
-- =============================================================================
-- Adds one finished volunteer with a Standard account (no password) to
-- Parking (department 1), active this year, so the 3.14.0 account features
-- can be tried locally:
--   - Scheduler: greyed out with a NO PASSWORD badge, drops refused
--   - Home page: listed on the Accounts to upgrade card (Send link)
--   - Invitations: a Yes or Maybe goes to Finish Your Account
--
-- Person: "Sam Standardtest", sam.standardtest@example.com, 518-555-0142
-- (example.com and 555-01xx never deliver; change the email / phone below
-- to your own to see the messages arrive).
--
-- Stops unless the database is albanyregional3_local. Safe to re-run: an
-- existing row with the same email is reported and left alone.
-- To remove it later, run removeTestStandardVolunteer at the bottom.
-- =============================================================================
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

DECLARE @db SYSNAME = DB_NAME();
IF @db <> N'albanyregional3_local'
BEGIN
    RAISERROR('createTestStandardVolunteer.sql is for the local database only (this is %s).', 16, 1, @db) WITH NOWAIT;
    SET NOEXEC ON;
END
GO

EXEC sp_set_session_context N'scope', N'system';
EXEC sp_set_session_context N'department_id', 1;
GO

DECLARE @email NVARCHAR(255) = N'sam.standardtest@example.com';
DECLARE @phone NVARCHAR(30)  = N'518-555-0142';
DECLARE @id INT = (SELECT TOP 1 id FROM dbo.volunteer_in WHERE email = @email);

IF @id IS NOT NULL
BEGIN
    PRINT CONCAT('Already there: volunteer ', @id, ' (', @email, ') - left as it is.');
END
ELSE
BEGIN
    BEGIN TRANSACTION;

    INSERT INTO dbo.volunteer_in (
        registration_id, firstName, lastName, email, phone,
        accountType, registration_status, registration_completed_at, last_step,
        gender, dobirth, stamina, assignedToConv, congregation,
        smsCapable, edited_by, last_updated
    )
    VALUES (
        NEWID(), N'Sam', N'Standardtest', @email, @phone,
        'non-registered', 'completed', SYSUTCDATETIME(), 'notes',
        'male', '1980-01-01', 3, 1, N'Test Congregation',
        1, N'createTestStandardVolunteer.sql', SYSUTCDATETIME()
    );
    SET @id = SCOPE_IDENTITY();

    INSERT INTO dbo.department_members (volunteer_id, department_id, active_current_year)
    VALUES (@id, 1, 1);

    COMMIT TRANSACTION;
    PRINT CONCAT('Added volunteer ', @id, ' (Sam Standardtest, ', @email, ') to department 1, active this year.');
END

SELECT v.id, v.firstName, v.lastName, v.email, v.accountType,
       CASE WHEN v.passwordHash IS NULL THEN 'no' ELSE 'yes' END AS has_password,
       v.registration_status, m.department_id, m.active_current_year
FROM   dbo.volunteer_in v
LEFT JOIN dbo.department_members m ON m.volunteer_id = v.id
WHERE  v.email = @email;
GO

SET NOEXEC OFF;
GO

-- -----------------------------------------------------------------------------
-- removeTestStandardVolunteer: uncomment and run to take the test person out
-- again (local only). Seats first, then the membership, then the person.
-- -----------------------------------------------------------------------------
-- EXEC sp_set_session_context N'scope', N'system';
-- DECLARE @rid INT = (SELECT id FROM dbo.volunteer_in WHERE email = N'sam.standardtest@example.com');
-- DELETE FROM dbo.shift_slot_assignments WHERE volunteer_id = @rid;
-- DELETE FROM dbo.department_members    WHERE volunteer_id = @rid;
-- DELETE FROM dbo.volunteer_in          WHERE id = @rid;
