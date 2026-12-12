// Runs against the Firestore emulator: npm test (starts it with firebase emulators:exec).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../src/app.ts";
import { changeVault, readVault } from "../src/store.ts";

assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run with the Firestore emulator.");
const listener = createApp().listen(0, "127.0.0.1");
await new Promise(resolve => listener.once("listening", resolve));
const url = "http://127.0.0.1:" + (listener.address() as AddressInfo).port;
after(() => listener.close());

async function connect() {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url + "/mcp")));
  return client;
}

test("health check answers", async () => {
  assert.deepEqual(await (await fetch(url + "/health")).json(), { ok: true });
});

test("vault_overview describes the signed-in user's vault, with private details hidden", async () => {
  const uid = "overview-" + crypto.randomUUID().slice(0, 8);
  process.env.DEV_USER_ID = uid;
  await changeVault(uid, { kind: "create", fields: { title: "Style", text: "Short answers. [[CLIENT: Acme]]", type: "Preference", collectionId: "general", icon: "pen", color: "violet" } });
  await changeVault(uid, { kind: "create", fields: { title: "Chat about MCP", text: "Goal: plan", type: "Session", collectionId: "general", icon: "history", color: "blue" } });
  const style = (await readVault(uid)).data.notes.find(n => n.title === "Style")!;
  await changeVault(uid, { kind: "star", id: style.id, starred: true });
  await changeVault(uid, { kind: "bundle", name: "Daily", noteIds: [style.id], target: "project" });

  const client = await connect();
  assert.deepEqual((await client.listTools()).tools.map(t => t.name), ["vault_overview"]);
  const result = await client.callTool({ name: "vault_overview", arguments: {} });
  const text = (result.content as { type: string; text: string }[])[0].text;
  assert.match(text, /- General: 1 note \(1 preference\)/);
  assert.match(text, /- Daily: 1 note, for Claude Project instructions/);
  assert.match(text, /Handoffs: 1\n- Chat about MCP/);
  assert.match(text, /Starred notes: Style/);
  assert.doesNotMatch(text, /Acme/);
  await client.close();
});

test("an empty vault is described without being created", async () => {
  const uid = "empty-" + crypto.randomUUID().slice(0, 8);
  process.env.DEV_USER_ID = uid;
  const client = await connect();
  const result = await client.callTool({ name: "vault_overview", arguments: {} });
  assert.match((result.content as { text: string }[])[0].text, /- General: 0 notes[\s\S]*Saved contexts:\n- none[\s\S]*Handoffs: 0/);
  assert.equal((await readVault(uid)).version, 0);
  await client.close();
});

test("requests are refused without a signed-in user, and other hosts are refused", async () => {
  const saved = process.env.DEV_USER_ID;
  delete process.env.DEV_USER_ID;
  try {
    const res = await fetch(url + "/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    assert.equal(res.status, 401);
  } finally { process.env.DEV_USER_ID = saved; }
  const port = (listener.address() as AddressInfo).port;
  const { request } = await import("node:http");
  const status = await new Promise<number>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/health", headers: { host: "evil.example" } }, res => { res.resume(); resolve(res.statusCode!); });
    req.on("error", reject); req.end();
  });
  assert.equal(status, 403);
});
