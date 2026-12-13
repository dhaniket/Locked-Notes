// The HTTP app: OAuth sign-in for AI apps, GET /health, and the MCP endpoint at POST /mcp
// (Streamable HTTP, stateless: one MCP server per request; every request needs a valid access token).
import type { Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { createServer } from "./tools.ts";
import { limitsOf, resourceOf, scopes, supportedScopes, type Config } from "./config.ts";
import { FirestoreOAuthProvider, approvalRouter } from "./oauth.ts";

const rpcError = (res: Response, status: number, message: string) =>
  res.status(status).json({ jsonrpc: "2.0", error: { code: status === 405 ? -32000 : -32603, message }, id: null });

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** host: where the server listens. Requests with another Host header are refused: on localhost any non-local host
    (DNS rebinding protection), online anything but PUBLIC_URL's host. */
export function createApp(config: Config, host = "127.0.0.1") {
  const online = !loopback.has(config.publicUrl.hostname);
  const app = createMcpExpressApp({ host, ...(online && { allowedHosts: [config.publicUrl.hostname] }) });
  app.disable("x-powered-by");
  // Cloud Run's front end adds the visitor's IP to X-Forwarded-For; trust that one hop only.
  if (config.trustProxy) app.set("trust proxy", 1);
  const resource = resourceOf(config);
  const limits = limitsOf(config);
  const provider = new FirestoreOAuthProvider(config);
  const tooMany = (message: string) => ({ windowMs: 60_000, standardHeaders: "draft-8" as const, legacyHeaders: false,
    handler: (_req: Request, res: Response) => { res.status(429).json({ error: message }); } });

  // Local development only: let browser-based tools on this computer (such as MCP Inspector) call the server.
  if (process.env.FIRESTORE_EMULATOR_HOST) app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && origin !== config.webOrigin && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      res.set({ "Access-Control-Allow-Origin": origin, "Vary": "Origin", "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "content-type, accept, authorization, mcp-protocol-version, mcp-session-id, last-event-id",
        "Access-Control-Expose-Headers": "mcp-session-id, www-authenticate" });
      if (req.method === "OPTIONS") { res.sendStatus(204); return; }
    }
    next();
  });

  app.get("/health", (_req, res) => { res.json({ ok: true }); });
  app.use(mcpAuthRouter({ provider, issuerUrl: config.publicUrl, resourceServerUrl: resource, scopesSupported: supportedScopes, resourceName: "Locked Notes" }));
  // The /connect page's calls read Firestore, so they are limited per IP.
  app.use("/oauth", rateLimit({ ...tooMany("Too many attempts. Wait a minute and try again."), limit: limits.approvalsPerMinute }));
  app.use(approvalRouter(config));

  const signedIn = requireBearerAuth({ verifier: provider, requiredScopes: [scopes.read], resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resource), expectedResource: resource });
  // Per person, after sign-in: an AI app stuck in a loop can't read the vault thousands of times.
  const perPerson = rateLimit({ ...tooMany("Too many requests from this account. Wait a minute and try again."), limit: limits.mcpPerMinute,
    keyGenerator: req => "uid:" + String(req.auth?.extra?.uid ?? "") });
  app.post("/mcp", signedIn, perPerson, async (req, res) => {
    const server = createServer(req.auth);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { void transport.close(); void server.close(); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error("MCP request failed:", error);
      if (!res.headersSent) rpcError(res, 500, "Internal server error.");
    }
  });
  // Stateless server: no event stream to open and no session to end.
  app.get("/mcp", (_req, res) => { res.set("Allow", "POST"); rpcError(res, 405, "Method not allowed."); });
  app.delete("/mcp", (_req, res) => { res.set("Allow", "POST"); rpcError(res, 405, "Method not allowed."); });
  return app;
}
