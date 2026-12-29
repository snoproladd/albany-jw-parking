# Backups

The live database runs in SQL Server on the self-hosted server. This page is
about its backups: native SQL Server `.bak` files, which hold everything,
row-level security included.

A backup holds real volunteer data: keep it out of the repo and out of shared
folders.

## Making a backup

On the server:

```bash
sudo /opt/albanyjwparking/sqlbackup.sh
```

It writes `albanyregional3-<date>-<time>.bak`, checks the file, and removes ones
older than 14 days. Run it before any release that changes the database schema.
Copies are also kept away from the server; look now and then that the newest
one is recent.

## Restoring on a development computer

Restore under a new name, never over a database in use. SQL Server must be the
same version as the server's or newer.

1. Put the `.bak` where the local SQL Server can read it, such as its own backup
   folder, and list the files inside:

   ```powershell
   sqlcmd -S "tcp:localhost,1433" -E -C -Q "RESTORE FILELISTONLY FROM DISK = N'<folder>\<file>.bak'"
   ```

2. Restore it, moving each file listed to a new name:

   ```sql
   RESTORE DATABASE [<new-name>] FROM DISK = N'<folder>\<file>.bak'
   WITH MOVE N'<data file>' TO N'<data folder>\<new-name>.mdf',
        MOVE N'<log file>'  TO N'<data folder>\<new-name>.ldf',
        CHECKSUM, STATS = 10;
   ```

3. Connect the app's login (`parking_dev`), as in
   [DEVELOPMENT.md → Local SQL Server](DEVELOPMENT.md#local-sql-server).

4. Delete the extra copy of the `.bak`.

Safe mode keeps a development copy from texting or emailing the volunteers in it
(see [DEVELOPMENT.md](DEVELOPMENT.md#safe-mode-texts-emails-and-sharepoint)).

## Restoring the live database

Restore into a new database first and check it. Then stop the app, swap the
names, and start it again. Take a fresh backup before touching anything.
