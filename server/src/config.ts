// Server settings. Locally (Firestore emulator) safe defaults are used; in production every value must be set.
export type Config = {
  /** Where this server is reached, e.g. https://…run.app. Also the OAuth issuer. */
  publicUrl: URL;
  /** The website, where people sign in and approve a connection (the /connect page). */
  webOrigin: string;
  /** Secret for signing access tokens; at least 32 characters. */
  tokenSecret: string;
  /** Behind Cloud Run's front end: take the visitor's IP from X-Forwarded-For, so per-IP limits see real visitors. */
  trustProxy?: boolean;
  /** Overrides for the cost limits below (tests use small ones). */
  limits?: Partial<Limits>;
};

/** Limits that keep bots and runaway AI loops from running up Firestore and Cloud Run costs. */
export type Limits = {
  /** New AI-app registrations per day, for the whole server. */
  registrationsPerDay: number;
  /** MCP requests per person per minute. */
  mcpPerMinute: number;
  /** Calls to the /connect page's endpoints per IP per minute. */
  approvalsPerMinute: number;
};
export const defaultLimits: Limits = { registrationsPerDay: 200, mcpPerMinute: 60, approvalsPerMinute: 30 };
export const limitsOf = (config: Config): Limits => ({ ...defaultLimits, ...config.limits });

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
    tokenSecret: process.env.TOKEN_SECRET ?? (local ? "local-emulator-only-secret-never-used-in-production" : ""),
    trustProxy: process.env.TRUST_PROXY === "true"
  };
  if (!config.webOrigin || config.tokenSecret.length < 32) throw new Error("Set PUBLIC_URL, WEB_ORIGIN and TOKEN_SECRET (32+ characters).");
  if (!local && config.publicUrl.protocol !== "https:") throw new Error("PUBLIC_URL must use https in production.");
  return config;
}

export const resourceOf = (config: Config) => new URL("/mcp", config.publicUrl);
