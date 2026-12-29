/**
 * @file scripts/checkEnv.js
 * @description Lists which of the app's settings are in .env (3.24.1). Shows
 * names only, never values. Changes nothing.
 *
 * Run: npm run check:env
 */

import "dotenv/config";
import { SETTING_NAMES } from "../src/config/secretMap.js";

/** Settings replaced by another one, or fine to leave out. */
const OPTIONAL = Object.freeze({
    SIGN_PHOTOS_STORAGE_ACCOUNT: "not needed with BLOB_CONNECTION_STRING",
    GOOGLE_SERVER_API_KEY: "only for finding the convention city's time zone",
    AZSQLPort: "1433 when left out",
    IONOS_SMTP_PORT: "587 when left out",
    AZURE_OPENAI_DEPLOYMENT: "gpt-4o when left out",
});

/** Settings only a development copy uses. */
const LOCAL = Object.freeze(["DEV_ALLOWED_RECIPIENTS", "BLOB_CONNECTION_STRING"]);

const has = (name) => Boolean((process.env[name] || "").trim());
const names = [...SETTING_NAMES, ...LOCAL];
const missing = names.filter((n) => !has(n) && !OPTIONAL[n]);

console.log("\nSettings in .env (names only):\n");
for (const name of names) {
    const note = !has(name) && OPTIONAL[name] ? ` (optional: ${OPTIONAL[name]})` : "";
    console.log(`  ${has(name) ? "set    " : "MISSING"}  ${name}${note}`);
}
if (has("AZURE_KEY_VAULT_URL")) console.log("\nAZURE_KEY_VAULT_URL is still set. It isn't used here and can be removed.");
console.log(missing.length ? `\nMissing: ${missing.join(", ")}` : "\nEverything needed is there.");
process.exitCode = missing.length ? 1 : 0;
