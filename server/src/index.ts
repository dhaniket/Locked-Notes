import { createApp } from "./app.ts";

const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.PORT ?? 8787);
createApp(host).listen(port, host, error => {
  if (error) { console.error(error); process.exit(1); }
  console.log("Locked Notes MCP server: http://" + (host.includes(":") ? "[" + host + "]" : host) + ":" + port + "/mcp" + (process.env.FIRESTORE_EMULATOR_HOST ? " (Firestore emulator)" : ""));
});
