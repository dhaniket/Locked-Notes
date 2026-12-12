// The HTTP app: GET /health and the MCP endpoint at POST /mcp (Streamable HTTP, stateless: one MCP server per request).
import type { Response } from "express";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer } from "./tools.ts";
import { devAuth, type AuthedRequest } from "./auth.ts";

const rpcError = (res: Response, status: number, message: string) =>
  res.status(status).json({ jsonrpc: "2.0", error: { code: status === 405 ? -32000 : -32603, message }, id: null });

/** host: where the server listens. On localhost, requests with another Host header are refused (DNS rebinding protection). */
export function createApp(host = "127.0.0.1") {
  const app = createMcpExpressApp({ host });
  app.disable("x-powered-by");
  // Local development only: let browser-based tools on this computer (such as MCP Inspector) call the server.
  if (process.env.FIRESTORE_EMULATOR_HOST) app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      res.set({ "Access-Control-Allow-Origin": origin, "Vary": "Origin", "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "content-type, accept, authorization, mcp-protocol-version, mcp-session-id, last-event-id",
        "Access-Control-Expose-Headers": "mcp-session-id, www-authenticate" });
      if (req.method === "OPTIONS") { res.sendStatus(204); return; }
    }
    next();
  });
  app.get("/health", (_req, res) => { res.json({ ok: true }); });
  app.post("/mcp", devAuth, async (req: AuthedRequest, res) => {
    const server = createServer();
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
