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
  assert.deepEqual((await client.listTools()).tools.map(t => t.name), ["vault_overview", "search_notes", "get_note", "list_contexts", "get_context", "get_latest_handoff"]);
  assert.ok((await client.listTools()).tools.every(t => t.annotations?.readOnlyHint === true));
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

/** A vault with two collections, a private detail, an edited saved context and two handoffs. */
async function seeded() {
  const uid = "read-" + crypto.randomUUID().slice(0, 8);
  process.env.DEV_USER_ID = uid;
  const fields = (title: string, text: string, type: "Preference" | "Context" | "Instruction" | "Session", collectionId = "general") =>
    ({ kind: "create", fields: { title, text, type, collectionId, icon: "pen", color: "violet" } }) as const;
  await changeVault(uid, { kind: "collection", name: "Work", color: "blue" });
  const work = (await readVault(uid)).data.collections.find(c => c.name === "Work")!.id;
  await changeVault(uid, fields("Writing style", "Short, direct answers.", "Preference"));
  await changeVault(uid, fields("Client project", "We build the portal for [[CLIENT: Acme Corp]] in TypeScript.", "Context", work));
  await changeVault(uid, fields("Old chat", "## Goal\nFirst plan", "Session"));
  await new Promise(r => setTimeout(r, 5));
  await changeVault(uid, fields("Plan the MCP server", "## Goal\nPlan the MCP server\n## Next steps\nPhase 2 read tools", "Session"));
  const { data } = await readVault(uid);
  const id = (title: string) => data.notes.find(n => n.title === title)!.id;
  await changeVault(uid, { kind: "bundle", name: "Work chat", noteIds: [id("Client project")], target: "project" });
  return { uid, id, client: await connect() };
}
const body = (result: unknown) => ((result as { content: { text: string }[] }).content[0].text);

test("search_notes finds notes by words, collection, type and star, never by private values", async () => {
  const { client } = await seeded();
  const all = body(await client.callTool({ name: "search_notes", arguments: {} }));
  assert.match(all, /^4 notes found:/);
  assert.match(all, /Plan the MCP server \(handoff; id /);
  assert.match(body(await client.callTool({ name: "search_notes", arguments: { query: "typescript portal" } })), /^1 note found:\n- Client project \(background in Work; id .*\n  We build the portal for \[CLIENT\] in TypeScript\./);
  assert.equal(body(await client.callTool({ name: "search_notes", arguments: { query: "Acme" } })), "No notes match.");
  assert.match(body(await client.callTool({ name: "search_notes", arguments: { collection: "work" } })), /^1 note found/);
  assert.match(body(await client.callTool({ name: "search_notes", arguments: { type: "handoff", limit: 1 } })), /^2 notes found:\n- Plan the MCP server[\s\S]*1 more match/);
  const missing = await client.callTool({ name: "search_notes", arguments: { collection: "Nope" } });
  assert.equal(missing.isError, true);
  assert.match(body(missing), /Collections: General, Work\./);
  await client.close();
});

test("get_note returns one note in full with private details hidden", async () => {
  const { client, id } = await seeded();
  const note = body(await client.callTool({ name: "get_note", arguments: { id: id("Client project") } }));
  assert.match(note, /^# Client project\nType: background, in Work · saved .* UTC\n\nWe build the portal for \[CLIENT\] in TypeScript\.$/);
  const missing = await client.callTool({ name: "get_note", arguments: { id: "nope" } });
  assert.equal(missing.isError, true);
  await client.close();
});

test("list_contexts and get_context return saved contexts as the user would copy them", async () => {
  const { client, uid } = await seeded();
  assert.match(body(await client.callTool({ name: "list_contexts", arguments: {} })), /^- Work chat: 1 note, for Claude Project instructions \(id /);
  const context = body(await client.callTool({ name: "get_context", arguments: { name: "work" } }));
  assert.match(context, /^Saved context "Work chat" \(1 note, formatted for Claude Project instructions\):/);
  assert.match(context, /\[CLIENT\]/);
  assert.doesNotMatch(context, /Acme/);
  const { data } = await readVault(uid);
  const bundle = data.bundles![0];
  const { formatContext } = await import("../../src/lib/vault.ts");
  assert.equal(context.split("\n\n").slice(1).join("\n\n"), formatContext(data.notes.filter(n => bundle.noteIds.includes(n.id)), data.collections, "project", true));
  assert.match(body(await client.callTool({ name: "get_context", arguments: { name: "work", destination: "claude-md" } })), /formatted for CLAUDE\.md/);
  const missing = await client.callTool({ name: "get_context", arguments: { name: "holiday" } });
  assert.equal(missing.isError, true);
  assert.match(body(missing), /Saved contexts: Work chat\./);
  await client.close();
});

test("get_latest_handoff returns the newest handoff ready to continue, and lists older ones", async () => {
  const { client } = await seeded();
  const latest = body(await client.callTool({ name: "get_latest_handoff", arguments: {} }));
  assert.match(latest, /^Latest handoff, saved .* UTC:\n\n/);
  assert.match(latest, /Where we left off[\s\S]*Plan the MCP server[\s\S]*Phase 2 read tools/);
  assert.match(latest, /Other recent handoffs[\s\S]*- Old chat \(saved /);
  process.env.DEV_USER_ID = "none-" + crypto.randomUUID().slice(0, 8);
  assert.match(body(await (await connect()).callTool({ name: "get_latest_handoff", arguments: {} })), /^No handoffs are saved yet/);
  await client.close();
});
