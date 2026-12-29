-- =============================================================================
-- checkDuplicateContacts.sql   (3.25.1)   READ ONLY: changes nothing
-- =============================================================================
-- 1. Phone numbers more than one person has (compared by digits).
-- 2. Email addresses more than one person has.
-- 3. People who want shift reminder texts but are marked as unable to receive
--    texts. Before 3.25.1, saving Contact on the oversight edit page cleared
--    that mark, which stops their reminders. Check with them before changing
--    it; some may have said no themselves.
-- Archived and deleted records are left out.
--
-- The output shows names and numbers: don't share or commit it.
--   sqlcmd -S "tcp:localhost,1433" -E -C -I -d <database> -i scripts\checkDuplicateContacts.sql
-- =============================================================================
SET NOCOUNT ON;
EXEC sp_set_session_context N'scope', N'system';

SELECT v.id, v.firstName, v.lastName, v.email, v.phone, v.registration_status,
       v.sms_shift_alerts_opt_in, v.smsCapable, v.edited_by, v.last_updated,
       LOWER(LTRIM(RTRIM(v.email))) AS email_key,
       CASE WHEN LEN(d.digits) = 11 AND LEFT(d.digits, 1) = N'1' THEN RIGHT(d.digits, 10) ELSE d.digits END AS phone_key
INTO   #people
FROM   dbo.volunteer_in v
CROSS APPLY (SELECT REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(v.phone, N''), N'(', N''), N')', N''), N'-', N''), N' ', N''), N'.', N''), N'+', N'') AS digits) d
WHERE  v.registration_status NOT IN ('archived', 'deleted');

PRINT '--- 1. Shared phone numbers';
SELECT phone_key AS phone, id, LEFT(firstName, 20) AS first_name, LEFT(lastName, 25) AS last_name, registration_status
FROM   #people
WHERE  phone_key <> N'' AND phone_key IN (SELECT phone_key FROM #people GROUP BY phone_key HAVING COUNT(*) > 1)
ORDER BY phone_key, lastName, firstName;

PRINT '--- 2. Shared email addresses';
SELECT LEFT(email_key, 45) AS email, id, LEFT(firstName, 20) AS first_name, LEFT(lastName, 25) AS last_name, registration_status
FROM   #people
WHERE  email_key <> N'' AND email_key IN (SELECT email_key FROM #people GROUP BY email_key HAVING COUNT(*) > 1)
ORDER BY email_key, lastName, firstName;

PRINT '--- 3. Wants shift reminders, but marked as unable to receive texts';
SELECT id, LEFT(firstName, 20) AS first_name, LEFT(lastName, 25) AS last_name, phone_key AS phone,
       LEFT(edited_by, 40) AS last_edited_by, CONVERT(date, last_updated) AS last_updated
FROM   #people
WHERE  sms_shift_alerts_opt_in = 1 AND ISNULL(smsCapable, 0) = 0
ORDER BY lastName, firstName;

DROP TABLE #people;
