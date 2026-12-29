/**
 * @file scripts/devStorage.js
 * @description Local file storage for development (3.24.1): starts Azurite,
 * the same storage server the live site uses, and creates the app's
 * containers. Keep it running next to `npm run dev`; Ctrl+C stops it.
 *
 * Needs BLOB_CONNECTION_STRING=UseDevelopmentStorage=true in .env. Files are
 * kept outside the repo: in AZURITE_DIR, else C:\SqlBackups\azurite on
 * Windows or ~/azurite-albanyjwparking elsewhere. The first run downloads
 * Azurite through npx.
 *
 * Run: npm run dev:storage
 */

import "dotenv/config";
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { BlobServiceClient } from "@azure/storage-blob";

/** The one connection string this script works with: storage on this computer. */
const LOCAL_STORAGE = "UseDevelopmentStorage=true";

/** Azurite's version, fixed so every start is the same. */
const AZURITE = "azurite@3.38.0";

/** Every container the app uses (lib/blobStorage.js). */
const CONTAINERS = Object.freeze(["sign-photos", "published-files", "lessons-learned", "maps-files", "decently-files"]);

const dir = process.env.AZURITE_DIR
    || (process.platform === "win32" ? "C:\\SqlBackups\\azurite" : path.join(os.homedir(), "azurite-albanyjwparking"));

/**
 * Create the containers once Azurite answers (it needs a moment to start,
 * longer when npx downloads it).
 *
 * @returns {Promise<void>}
 */
async function createContainers() {
    const service = BlobServiceClient.fromConnectionString(LOCAL_STORAGE, { retryOptions: { maxTries: 1 } });
    for (let attempt = 1; ; attempt++) {
        try {
            for (const name of CONTAINERS) await service.getContainerClient(name).createIfNotExists();
            console.log(`\nLocal file storage is ready. Files are in ${dir}\nLeave this window open; Ctrl+C stops it.\n`);
            return;
        } catch (err) {
            if (attempt >= 120) throw err;
            await new Promise((resolve) => setTimeout(resolve, 1000));
        }
    }
}

if ((process.env.BLOB_CONNECTION_STRING || "").trim() !== LOCAL_STORAGE) {
    console.warn(`The app won't use this storage until .env has:\n  BLOB_CONNECTION_STRING=${LOCAL_STORAGE}\n`);
}

fs.mkdirSync(dir, { recursive: true });
// One command line through the shell, because npx is a .cmd file on Windows.
const child = spawn(
    `npx --yes --package=${AZURITE} azurite-blob --silent --disableTelemetry --skipApiVersionCheck --blobHost 127.0.0.1 --location "${dir}"`,
    { stdio: "inherit", shell: true },
);
child.on("exit", (code) => process.exit(code ?? 0));

createContainers().catch((err) => {
    console.error("Couldn't create the containers:", err.message);
    child.kill();
    process.exitCode = 1;
});
