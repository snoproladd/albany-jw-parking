# Development Guide

Local setup, configuration, and deployment for Albany JW Parking.
See [ARCHITECTURE.md](ARCHITECTURE.md) for project structure and
[DATABASE.md](DATABASE.md) for the schema reference.

---

## Local Development

### Prerequisites

- Node.js 22+
- A local SQL Server 2025 Express (see "Local SQL Server" below)
- A `.env` file (see below)

### Setup

```bash
git clone https://github.com/snoproladd/albany-jw-parking.git
cd albany-jw-parking
npm install
```

Create a `.env` file in the project root with the variables listed in the
**Environment Variables** section below.

```bash
npm run dev
```

The app starts at `http://localhost:3000`.

### Dev Script

```json
"dev": "nodemon --require ./set-local-env.js index.js"
```

`set-local-env.js` makes sure the app runs as a development copy. Every
setting comes from `.env`; no Azure Key Vault is needed (3.24.1).

- `npm run check:env` lists which settings `.env` has (names only).
- `npm run dev:storage`, in a second window, runs local file storage.

### Safe mode: texts, emails and SharePoint

A development copy uses the real Twilio, email and SharePoint accounts, and its
database can hold real volunteers. So unless `NODE_ENV=production`
(`lib/outbound.js`, 3.24.1):

- texts and emails go **only** to the people in `DEV_ALLOWED_RECIPIENTS` (email
  addresses and phone numbers, comma-separated). Without it nothing is sent.
  This covers the shift reminders and capacity alerts too;
- nothing is uploaded to SharePoint unless `DEV_ALLOW_SHAREPOINT=1`;
- links in emails and texts point to the local site.

The startup log says which mode is on: `Outbound: SAFE MODE …` or
`Outbound: LIVE …`. The live site must say LIVE. Send only through
`lib/messaging.js` and `uploadToOneDrive()`, where this is checked.

### Local file storage

Photos, published PDFs, lessons, maps and Decently files live in blob storage.
Locally that is Azurite, as on the server: put
`BLOB_CONNECTION_STRING=UseDevelopmentStorage=true` in `.env` and keep
`npm run dev:storage` running. It creates the containers and keeps the files in
`C:\SqlBackups\azurite` (or `AZURITE_DIR`). It starts empty.

---

### Demo Environment

A demo instance runs at https://demo.albanyjwparking.org. All data is isolated
in a separate `demo` SQL schema via a contained SQL user (`<demo-db-user>`) whose
`DEFAULT_SCHEMA = demo`. Routing is transparent — `AsyncLocalStorage` propagates
the demo flag through the request pipeline; `getSqlPool()` and `query()` route
automatically based on hostname. Outbound email and SMS are suppressed in demo context.

Demo credentials are displayed on the demo login page.

To re-seed demo data: `node scripts/seedDemo.js`
To preview what the seed will clear first: `node scripts/seedDemo.js --plan`

The seed's volunteer roster is fictional (made-up names, shifted birth dates).
It seeds the current calendar year, or `DEMO_YEAR` if set, and moves the
dates to the same weekdays.

---

## Environment Variables

Create a `.env` file at the repo root with the following (on the server they are
in the env files next to `compose.yaml`):

```env
# SQL Server (see "Local SQL Server" below)
AZSQLServer=localhost
AZSQLDB=your-database-name
AZSQLPort=1433
SQL_AUTH=sql
SQL_USER=parking_dev
SQL_PASSWORD=your-local-password
# SQL_INSTANCE=SQLEXPRESS        # only if not listening on a fixed port
SQL_TRUST_SERVER_CERT=1          # accept a local server's self-signed certificate
# SQL_ENCRYPT=0                  # only if the server can't do TLS at all (not needed for Express)

# Safe mode: the only people this copy may text and email
DEV_ALLOWED_RECIPIENTS=you@example.com, 555-555-0100

# Local file storage (npm run dev:storage)
BLOB_CONNECTION_STRING=UseDevelopmentStorage=true

# Session
SESSION_SECRET=a-long-random-string

# Email (IONOS SMTP)
IONOS_SMTP_HOST=smtp.ionos.com
IONOS_SMTP_PORT=587
IONOS_SMTP_USER_INFO=noreply@yourdomain.com
IONOS_SMTP_PASS=your-smtp-password

# SMS (Twilio)
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=your-auth-token
TWILIO_MSG_SID=MGxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

# Email Validation (Kickbox)
KICKBOX_API_KEY=your-kickbox-api-key

# Google Maps Platform (Maps JavaScript API)
# Used by the Sign Map page at /signs/map
GOOGLE_MAPS_API_KEY=your-google-maps-api-key

# Sign in with Google (optional: without both, the Google buttons are hidden).
# An OAuth "Web application" client in Google Cloud, with these return addresses:
#   https://<site>/auth/google/callback and http://localhost:3000/auth/google/callback
# A development copy always returns to localhost, so open it as localhost.
# GOOGLE_OAUTH_CLIENT_ID=your-client-id.apps.googleusercontent.com
# GOOGLE_OAUTH_CLIENT_SECRET=your-client-secret

# Redis (local dev — optional, sessions use memory store if absent)
# REDIS_URL=redis://localhost:6379

# Demo environment
DEMO_DB_USER=<demo-db-user>
DEMO_DB_PASSWORD=your-demo-db-password
DEMO_HOSTNAME=parking-demo.local   # or demo.albanyjwparking.org in production

# Azure OpenAI (note analysis, SMS analysis, schedule analyzer, dashboard Ask).
# The deployment may be gpt-4o or a reasoning model (gpt-5 and later).
AZURE_OPENAI_ENDPOINT=https://<your-openai-resource>.openai.azure.com/
AZURE_OPENAI_KEY=your-key
AZURE_OPENAI_DEPLOYMENT=gpt-4o

# SharePoint folder for published files (optional). {year} becomes the
# active convention year. Default:
# GRAPH_FOLDER_PATH={year} Convention Parking/Documents for Distribution
```

> **Note:** `IONOS_SMTP_USER` (used in some legacy paths) is the same value
> as `IONOS_SMTP_USER_INFO`. Both are referenced in different route contexts.

---

## Local SQL Server

Development uses a local SQL Server 2025 Express, the same version as the live
server. Run the PowerShell below in PowerShell 7 as
administrator.

1. **Install SQL Server 2025 Express.** Choose *Custom*, not *Basic* (Basic is
   Windows authentication only). Pick *Database Engine Services*, keep the
   `SQLEXPRESS` instance name, choose *Mixed Mode* and *Add Current User*.
   Install the tools too:

   ```powershell
   winget install Microsoft.Sqlcmd
   dotnet tool install -g microsoft.sqlpackage
   ```

   If `SqlPackage /Version` says to install or update .NET, set
   `DOTNET_ROLL_FORWARD=Major` as a user environment variable and reopen
   PowerShell.

2. **Turn on TCP/IP on port 1433.** In SQL Server Configuration Manager
   (`SQLServerManager17.msc`) enable TCP/IP, then on *IP Addresses → IPAll*
   **clear *TCP Dynamic Ports*** and set *TCP Port* to `1433`. Express leaves
   dynamic ports on, and the server then listens on a random port (connections
   to 1433 are "actively refused"). The same change from PowerShell:

   ```powershell
   $inst = Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server' | Where-Object PSChildName -like 'MSSQL*.SQLEXPRESS'
   $ipAll = Join-Path $inst.PSPath 'MSSQLServer\SuperSocketNetLib\Tcp\IPAll'
   Set-ItemProperty $ipAll -Name TcpDynamicPorts -Value ''
   Set-ItemProperty $ipAll -Name TcpPort -Value '1433'
   Restart-Service 'MSSQL$SQLEXPRESS' -Force
   ```

   `-Force` is needed because the PolyBase and Launchpad services depend on SQL
   Server. The app uses neither; setting them to *Manual* startup is fine.
   Check the port with
   `Get-ChildItem 'C:\Program Files\Microsoft SQL Server\MSSQL*.SQLEXPRESS\MSSQL\Log\ERRORLOG' | Get-Content | Select-String 'listening'`.

3. **Allow contained users** — the demo login is a contained database user:

   ```powershell
   sqlcmd -S localhost,1433 -E -C -Q "EXEC sp_configure 'contained database authentication', 1; RECONFIGURE;"
   ```

4. **Restore a backup of the live database** under a name that can't be mistaken
   for it, as in [BACKUP.md](BACKUP.md#restoring-on-a-development-computer). It
   brings both the `dbo` and `demo` schemas, with row-level security on.

5. **Create a login for the app** (development only; `db_owner` lets migrations run):

   ```sql
   CREATE LOGIN parking_dev WITH PASSWORD = 'your-local-password', DEFAULT_DATABASE = [<database>_local];
   USE [<database>_local];
   CREATE USER parking_dev FOR LOGIN parking_dev;
   ALTER ROLE db_owner ADD MEMBER parking_dev;
   ```

   If the app later fails with "Login failed for user 'parking_dev'", the
   ERRORLOG gives the reason; for a password mismatch, run `ALTER LOGIN
   parking_dev WITH PASSWORD = '…'` with the value from `.env`.

6. **Point `.env` at it**, with the SQL Server settings above.

7. **Demo site locally.** The demo pool connects on the first request to
   `DEMO_HOSTNAME`, so that name must resolve to this machine (admin PowerShell):

   ```powershell
   Add-Content -Path C:\Windows\System32\drivers\etc\hosts -Value "`r`n127.0.0.1  parking-demo.local"
   ipconfig /flushdns
   ```

   Then open `http://parking-demo.local:3000`; the console logs
   `[DEMO] Pool connected.`

---

## Deployment

The app runs on two identical self-hosted servers, web-a and web-b
(`/opt/albanyjwparking`, Docker Compose, the `app` service only). A front door
shares visits between them and checks `/health`. SQL Server, file storage and
Valkey are on a separate data server. GitHub Actions only builds images; the
servers pull and deploy.

Both copies run at once, and briefly run different versions during a deploy:
- A migration must work with the version before it, and is run first.
- Anything kept in memory (rate limits, caches) is per copy.
- One copy at a time runs the background jobs (`lib/jobsLeader.js`).
- A setting has to be changed on both servers.

### Pipeline summary (`main.yml`)

1. Runs the strict route audit
2. Builds a Docker image from `Dockerfile`
3. Pushes it to `ghcr.io/snoproladd/albanyjwparking`:
    - `main` → `prod-<sha>` and `prod`
    - `testing` → `test-<sha>` and `test` (never production)

No Azure login and no repository secrets: it signs in with `GITHUB_TOKEN`.

### Deploying

From the desktop, in the Server folder (home network or VPN):

```powershell
.\Deploy-AlbanyJWParking.ps1 test-<full commit SHA>
```

It runs `deploy.sh` on web-b, then web-a, and stops if one fails.

`deploy/deploy.sh` is installed on both as `/opt/albanyjwparking/deploy.sh`. The app
service in `compose.yaml` uses `image: ${APP_IMAGE}`, set in `.env`.

```bash
sudo /opt/albanyjwparking/deploy.sh test-<sha>   # or prod-<sha>
sudo /opt/albanyjwparking/deploy.sh --list       # history, for rollback
```

It pulls the tag, recreates only `app`, waits up to 2 minutes for `/health`,
and redeploys the previous tag by itself if the new one is not healthy. The
server signs in to ghcr.io once with a read-only (`read:packages`) token.

### Running without Key Vault

If `AZURE_KEY_VAULT_URL` is unset or empty, Key Vault is skipped and every
setting comes from the environment (the startup log says `Key Vault disabled -
using environment only`). On the server these live in `app.env` and
`secrets.env` (chmod 600). The names are the keys of `SECRET_MAP` in
`src/config/secretMap.js`:

`KICKBOX_API_KEY`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_MSG_SID`,
`AZSQLServer`, `AZSQLDB`, `AZSQLPort`, `SESSION_SECRET`, `IONOS_SMTP_HOST`,
`IONOS_SMTP_PORT`, `IONOS_SMTP_USER_INFO`, `IONOS_SMTP_PASS`,
`GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`,
`GOOGLE_MAPS_API_KEY`, `GOOGLE_SERVER_API_KEY`, `SIGN_PHOTOS_STORAGE_ACCOUNT`,
`AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_KEY`, `AZURE_OPENAI_DEPLOYMENT`.

When the vault URL *is* set, Key Vault values win over the environment, as
before.

### Blob storage without Azure

Set `BLOB_CONNECTION_STRING` to use any storage endpoint by connection string,
such as Azurite on the server. It takes precedence over
`SIGN_PHOTOS_STORAGE_ACCOUNT`. Container names are unchanged: `sign-photos`,
`published-files`, `lessons-learned`, `maps-files`, `decently-files`.

### Azure (legacy)

The Azure App Service is stopped. When it ran, it used a Managed Identity to
read Key Vault and blob storage; Key Vault secret names map to env vars via
`SECRET_MAP`.
