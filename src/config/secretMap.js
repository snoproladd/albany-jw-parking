/**
 * @file src/config/secretMap.js
 * @description The app's settings: each environment variable and its old name
 * in Azure Key Vault. Used by azureConfig.js, and by scripts/checkEnv.js for
 * the names (3.24.1; was inside azureConfig.js).
 */

/** Environment variable → Key Vault secret name. */
export const SECRET_MAP = Object.freeze({
  KICKBOX_API_KEY: "kickboxBrowser",
  TWILIO_ACCOUNT_SID: "TwilioSID",
  TWILIO_AUTH_TOKEN: "TwilioAuthToken",
  TWILIO_MSG_SID: "TwilioMsgSID",
  AZSQLServer: "AZSQLServer",
  AZSQLDB: "AZSQLDB",
  AZSQLPort: "AZSQLPort",
  SESSION_SECRET: "CookieSession",
  IONOS_SMTP_HOST: "IonosSMTPHost",
  IONOS_SMTP_PORT: "IonosSMTPPort",
  IONOS_SMTP_USER_INFO: "IonosSMTPUserInfo",
  IONOS_SMTP_PASS: "IonosSMTPPass",
  GRAPH_TENANT_ID:     "GraphTenantId",
  GRAPH_CLIENT_ID:     "GraphClientId",
  GRAPH_CLIENT_SECRET: "GraphClientSecret",
  GOOGLE_MAPS_API_KEY: "GoogleMapsApiKey",
  GOOGLE_SERVER_API_KEY: "GoogleServerApiKey",
  SIGN_PHOTOS_STORAGE_ACCOUNT: "SignPhotosStorageAccount",
  AZURE_OPENAI_ENDPOINT:   "AzureOpenAIEndpoint",
  AZURE_OPENAI_KEY:        "AzureOpenAIKey",
  AZURE_OPENAI_DEPLOYMENT: "AzureOpenAIDeployment",
});

/** The settings' names in the environment. */
export const SETTING_NAMES = Object.freeze(Object.keys(SECRET_MAP));
