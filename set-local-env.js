/**
 * @file set-local-env.js
 * @description Local development bootstrap, loaded by `npm run dev`
 * (`nodemon --require ./set-local-env.js`) before the app starts.
 *
 * Reads .env and makes sure the app runs as a development copy, which keeps
 * safe mode on (lib/outbound.js): texts and emails go only to the people in
 * DEV_ALLOWED_RECIPIENTS. Every setting comes from .env; no Azure Key Vault
 * is needed (3.24.1). See docs/DEVELOPMENT.md for the settings.
 */

import "dotenv/config";

if (process.env.NODE_ENV === "production") {
    console.error("NODE_ENV is \"production\": `npm run dev` is for development copies only. Remove it from .env or the terminal.");
    process.exit(1);
}
process.env.NODE_ENV = "development";
