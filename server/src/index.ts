import { createApp } from "./app.ts";
import { configFromEnv } from "./config.ts";

const config = configFromEnv();
const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.PORT ?? 8787);
createApp(config, host).listen(port, host, error => {
  if (error) { console.error(error); process.exit(1); }
  console.log("Locked Notes MCP server: " + new URL("/mcp", config.publicUrl).href + (process.env.FIRESTORE_EMULATOR_HOST ? " (emulators; sign in on " + config.webOrigin + ")" : ""));
});
