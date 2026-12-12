// Server settings. Locally (Firestore emulator) safe defaults are used; in production every value must be set.
export type Config = {
  /** Where this server is reached, e.g. https://…run.app. Also the OAuth issuer. */
  publicUrl: URL;
  /** The website, where people sign in and approve a connection (the /connect page). */
  webOrigin: string;
  /** Secret for signing access tokens; at least 32 characters. */
  tokenSecret: string;
};

export const scopes = {
  read: "notes:read",
  write: "notes:write",
  privateRead: "private:read"
} as const;
export const supportedScopes: string[] = Object.values(scopes);

export function configFromEnv(): Config {
  const local = !!process.env.FIRESTORE_EMULATOR_HOST;
  const config = {
    publicUrl: new URL(process.env.PUBLIC_URL ?? (local ? "http://127.0.0.1:8787" : "")),
    webOrigin: process.env.WEB_ORIGIN ?? (local ? "http://localhost:5173" : ""),
    tokenSecret: process.env.TOKEN_SECRET ?? (local ? "local-emulator-only-secret-never-used-in-production" : "")
  };
  if (!config.webOrigin || config.tokenSecret.length < 32) throw new Error("Set PUBLIC_URL, WEB_ORIGIN and TOKEN_SECRET (32+ characters).");
  return config;
}

export const resourceOf = (config: Config) => new URL("/mcp", config.publicUrl);
