# Backups

Azure SQL keeps its own point-in-time backups of the production database
(restore from the Azure portal: the database → **Restore**). This page is about
the other kind: a **`.bacpac` file** — a complete, portable copy you keep
yourself, for example before a risky change, for a local test copy, or to move
the database to another server.

## Why not export the live database directly

Row-level security (`dbo.rls_department`, `demo.rls_department`) hides every
department's rows from a session that hasn't set a department or scope. A
SqlPackage export is such a session, so a `.bacpac` exported straight from the
live database is **missing rows** — and nothing warns you.

## Making a backup

```powershell
pwsh -ExecutionPolicy Bypass -File scripts\backupLive.ps1
```

What it does:

1. Copies the live database on Azure to a throwaway copy
   (`CREATE DATABASE … AS COPY OF …`) and waits until the copy is online.
   The live database is only read.
2. Counts every table on the copy with row-level security on and the system
   scope set.
3. Turns row-level security **off on the copy only** and counts again. The two
   counts must match, or the script stops without exporting.
4. Exports the copy to `C:\SqlBackups\backups\<database>-<date>-<time>.bacpac`
   (a browser sign-in window opens for SqlPackage).
5. Drops the copy — always, also after a failed step, because Azure bills it
   while it exists — and keeps only the newest 5 backups
   (`-KeepCount <n>` to change).

Output: `logs\backup\backup-<date>-<time>.log` (git-ignored). If the script
reports that it couldn't drop the copy, delete it in the Azure portal.

Needs PowerShell 7, `sqlcmd` (go-sqlcmd) signed in with `az login` as an
account that may create databases (the server's Entra admin), and SqlPackage.
The server name comes from `AZSQLServer` in `C:\SqlBackups\.env.azure`.

A `.bacpac` holds real volunteer data: keep it outside the repo and out of
shared or synced folders.

## Restoring from a backup

1. **Import** the file under a new name (never over the live database):

   ```powershell
   SqlPackage /Action:Import `
       /SourceFile:C:\SqlBackups\backups\<file>.bacpac `
       /TargetConnectionString:"Server=localhost,1433;Database=<new-name>;Integrated Security=True;TrustServerCertificate=True"
   ```

   For Azure, use the server's connection string with
   `Authentication=Active Directory Interactive`.

2. **Turn row-level security back on.** The backup was exported with it off,
   so the imported database has it off too:

   ```powershell
   sqlcmd -S "tcp:localhost,1433" -E -d <new-name> -b -i "scripts\migrations\department_rls_enable.sql"
   ```

3. **Users and passwords.** A `.bacpac` carries no passwords: set the demo
   user's password and create the app's login as in
   [DEVELOPMENT.md → Local SQL Server](DEVELOPMENT.md#local-sql-server-branch-work).

4. To replace production with a restored copy, restore into a new database
   first, check it, then swap names — the same way as a point-in-time restore.
