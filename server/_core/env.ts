import "dotenv/config";

export const ENV = {
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL || "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY || "",
  jwtSecret: process.env.JWT_SECRET || "",
  oauthServerUrl: process.env.OAUTH_SERVER_URL || "",
  appId: process.env.VITE_APP_ID || "",
  ownerOpenId: process.env.OWNER_OPEN_ID || "",
  ownerName: process.env.OWNER_NAME || "",
  databaseUrl: process.env.DATABASE_URL || "",
} as const;
