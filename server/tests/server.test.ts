// Runs against the Firebase Auth and Firestore emulators: npm test (starts them with firebase emulators:exec).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer as createHttpServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../src/app.ts";
import type { Config } from "../src/config.ts";
import { changeVault, firestore, readVault } from "../src/store.ts";
import { hash } from "../src/tokens.ts";

assert.ok(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST, "Run with the Auth and Firestore emulators.");
const listener = createHttpServer();
await new Promise<void>(resolve => listener.listen(0, "127.0.0.1", resolve));
const url = "http://127.0.0.1:" + (listener.address() as AddressInfo).port;
// Many sign-ins come from this one test address, so the per-IP limit for the /connect page is raised here;
// its own test uses a separate app with a small limit.
const config: Config = { publicUrl: new URL(url), webOrigin: "http://localhost:5173", tokenSecret: "test-only-secret-that-is-long-enough-123", limits: { approvalsPerMinute: 1000 } };
listener.on("request", createApp(config));
after(() => listener.close());

const redirectUri = "http://localhost:33418/callback";
const form = (values: Record<string, string>) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(values).toString() });
const json = (method: string, body: unknown, headers: Record<string, string> = {}) => ({ method, headers: { "content-type": "application/json", origin: config.webOrigin, ...headers }, body: JSON.stringify(body) });

/** A person signed in with the Auth emulator (as the website's sign-in would). */
async function person() {
  const res = await fetch("http://" + process.env.FIREBASE_AUTH_EMULATOR_HOST + "/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo", json("POST", { email: crypto.randomUUID() + "@example.test", password: "test-only-123", returnSecureToken: true }));
  const data = await res.json() as { idToken: string; localId: string };
  return { idToken: data.idToken, uid: data.localId };
}

async function registerApp(name = "Test AI") {
  const res = await fetch(url + "/register", json("POST", { client_name: name, redirect_uris: [redirectUri], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }));
  assert.equal(res.status, 201);
  return (await res.json() as { client_id: string }).client_id;
}

/** Starts a sign-in like an AI app does; returns the website's request id and the PKCE verifier. */
async function startSignIn(clientId: string, scope?: string) {
  const verifier = randomBytes(32).toString("base64url");
  const params = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirectUri, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: "s-123", resource: url + "/mcp", ...(scope && { scope }) });
  const res = await fetch(url + "/authorize?" + params, { redirect: "manual" });
  assert.equal(res.status, 302);
  const location = new URL(res.headers.get("location")!);
  assert.equal(location.origin + location.pathname, config.webOrigin + "/connect");
  return { requestId: location.searchParams.get("request")!, verifier };
}

const approve = (requestId: string, idToken: string, approveIt = true, scopes: string[] = []) =>
  fetch(url + "/oauth/approve", json("POST", { request: requestId, approve: approveIt, scopes }, { authorization: "Bearer " + idToken }));

const exchange = (clientId: string, code: string, verifier: string) =>
  fetch(url + "/token", form({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: clientId, redirect_uri: redirectUri, resource: url + "/mcp" }));

type Tokens = { access_token: string; refresh_token: string; scope: string; expires_in: number };
// One registered app shared by the tests' connections, as one Claude install is shared by its sign-ins. Registering
// a new app for every connection would hit the server's own limit of 20 registrations an hour per IP.
let sharedApp: Promise<string> | undefined;
/** The whole flow: (register,) authorize, approve on the website, exchange the code. */
async function connectApp(options: { scopes?: string[]; who?: Awaited<ReturnType<typeof person>>; newApp?: boolean } = {}) {
  const who = options.who ?? await person();
  const clientId = options.newApp ? await registerApp() : await (sharedApp ??= registerApp());
  const { requestId, verifier } = await startSignIn(clientId);
  const approved = await approve(requestId, who.idToken, true, options.scopes);
  assert.equal(approved.status, 200);
  const redirect = new URL((await approved.json() as { redirect: string }).redirect);
  assert.equal(redirect.searchParams.get("state"), "s-123");
  const res = await exchange(clientId, redirect.searchParams.get("code")!, verifier);
  assert.equal(res.status, 200);
  return { ...who, clientId, tokens: await res.json() as Tokens };
}

async function mcpClient(accessToken: string) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url + "/mcp"), { requestInit: { headers: { authorization: "Bearer " + accessToken } } }));
  return client;
}
const callMcp = (accessToken?: string) => fetch(url + "/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(accessToken && { authorization: "Bearer " + accessToken }) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
const body = (result: unknown) => ((result as { content: { text: string }[] }).content[0].text);

test("health check answers, and the OAuth discovery documents describe this server", async () => {
  assert.deepEqual(await (await fetch(url + "/health")).json(), { ok: true });
  const resource = await (await fetch(url + "/.well-known/oauth-protected-resource/mcp")).json() as { resource: string; authorization_servers: string[]; scopes_supported: string[] };
  assert.equal(resource.resource, url + "/mcp");
  assert.deepEqual(resource.authorization_servers, [url + "/"]);
  assert.deepEqual(resource.scopes_supported, ["notes:read", "notes:write", "private:read"]);
  const server = await (await fetch(url + "/.well-known/oauth-authorization-server")).json() as Record<string, unknown>;
  assert.equal(server.authorization_endpoint, url + "/authorize");
  assert.equal(server.registration_endpoint, url + "/register");
  assert.deepEqual(server.code_challenge_methods_supported, ["S256"]);
});

test("without a valid access token /mcp answers 401 and points to the sign-in metadata", async () => {
  for (const token of [undefined, "not-a-token"]) {
    const res = await callMcp(token);
    assert.equal(res.status, 401);
    assert.match(res.headers.get("www-authenticate")!, new RegExp("resource_metadata=\"" + url + "/.well-known/oauth-protected-resource/mcp\""));
  }
});

test("an app connects through the website and then reads only its person's vault", async () => {
  const alice = await connectApp();
  const bob = await connectApp();
  assert.equal(alice.tokens.scope, "notes:read");
  assert.equal(alice.tokens.expires_in, 3600);
  await changeVault(alice.uid, { kind: "create", fields: { title: "Alice note", text: "Hi.", type: "Preference", collectionId: "general", icon: "pen", color: "violet" } });
  const asAlice = await mcpClient(alice.tokens.access_token);
  assert.match(body(await asAlice.callTool({ name: "vault_overview", arguments: {} })), /- General: 1 note/);
  const asBob = await mcpClient(bob.tokens.access_token);
  assert.match(body(await asBob.callTool({ name: "vault_overview", arguments: {} })), /- General: 0 notes/);
  assert.equal((await readVault(bob.uid)).version, 0);
  const connection = (await firestore().doc("users/" + alice.uid + "/connections/" + alice.clientId).get()).data()!;
  assert.equal(connection.clientName, "Test AI");
  assert.equal(connection.redirectHost, "localhost:33418");
  assert.deepEqual(connection.scopes, ["notes:read"]);
  await asAlice.close(); await asBob.close();
});

test("the consent screen sees who is asking, and only ticked permissions are granted", async () => {
  const who = await person();
  const clientId = await registerApp("Claude");
  const { requestId, verifier } = await startSignIn(clientId, "notes:read notes:write private:read");
  const info = await fetch(url + "/oauth/request/" + requestId, { headers: { origin: config.webOrigin } });
  assert.equal(info.headers.get("access-control-allow-origin"), config.webOrigin);
  assert.deepEqual(await info.json(), { clientName: "Claude", redirectHost: "localhost:33418", scopes: ["notes:read", "notes:write", "private:read"] });
  const approved = await approve(requestId, who.idToken, true, ["notes:write", "admin"]);
  const code = new URL((await approved.json() as { redirect: string }).redirect).searchParams.get("code")!;
  const tokens = await (await exchange(clientId, code, verifier)).json() as Tokens;
  assert.equal(tokens.scope, "notes:read notes:write");
  const other = await fetch(url + "/oauth/request/" + requestId, { headers: { origin: "https://evil.example" } });
  assert.equal(other.headers.get("access-control-allow-origin"), null);
});

test("declining, reusing a code, a wrong PKCE verifier or a bad sign-in all fail", async () => {
  const who = await person();
  const clientId = await registerApp();
  const declined = await startSignIn(clientId);
  const no = new URL((await (await approve(declined.requestId, who.idToken, false)).json() as { redirect: string }).redirect);
  assert.equal(no.searchParams.get("error"), "access_denied");
  assert.equal((await approve(declined.requestId, who.idToken)).status, 410);
  const badLogin = await startSignIn(clientId);
  assert.equal((await approve(badLogin.requestId, "not-a-firebase-token")).status, 401);
  const flow = await startSignIn(clientId);
  const code = new URL((await (await approve(flow.requestId, who.idToken)).json() as { redirect: string }).redirect).searchParams.get("code")!;
  assert.equal((await exchange(clientId, code, randomBytes(32).toString("base64url"))).status, 400);
  assert.equal((await exchange(clientId, code, flow.verifier)).status, 200);
  assert.equal((await exchange(clientId, code, flow.verifier)).status, 400);
  assert.equal((await fetch(url + "/oauth/request/unknown")).status, 404);
});

test("refresh tokens rotate, and disconnecting on the website or revoking stops the app at once", async () => {
  const app = await connectApp();
  const refresh = (token: string) => fetch(url + "/token", form({ grant_type: "refresh_token", refresh_token: token, client_id: app.clientId }));
  const renewed = await refresh(app.tokens.refresh_token);
  assert.equal(renewed.status, 200);
  const next = await renewed.json() as Tokens;
  assert.equal((await refresh(app.tokens.refresh_token)).status, 400);
  assert.equal((await callMcp(next.access_token)).status, 200);
  // Disconnect as Account > Connected apps does: delete the connection.
  await firestore().doc("users/" + app.uid + "/connections/" + app.clientId).delete();
  assert.equal((await callMcp(next.access_token)).status, 401);
  assert.equal((await callMcp(app.tokens.access_token)).status, 401);
  assert.equal((await refresh(next.refresh_token)).status, 400);
  // Connecting again works and the revoke endpoint disconnects too.
  const again = await connectApp({ who: { uid: app.uid, idToken: app.idToken } });
  assert.equal((await callMcp(again.tokens.access_token)).status, 200);
  assert.equal((await fetch(url + "/revoke", form({ token: again.tokens.refresh_token, client_id: again.clientId }))).status, 200);
  assert.equal((await callMcp(again.tokens.access_token)).status, 401);
});

test("app registration accepts https and loopback redirects only", async () => {
  const register = (uri: string) => fetch(url + "/register", json("POST", { client_name: "X", redirect_uris: [uri], token_endpoint_auth_method: "none" }));
  assert.equal((await register("https://claude.ai/api/mcp/auth_callback")).status, 201);
  assert.equal((await register("http://evil.example/callback")).status, 400);
});

test("requests with another Host header are refused", async () => {
  const port = (listener.address() as AddressInfo).port;
  const status = await new Promise<number>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/health", headers: { host: "evil.example" } }, res => { res.resume(); resolve(res.statusCode!); });
    req.on("error", reject); req.end();
  });
  assert.equal(status, 403);
});

test("vault_overview describes the vault with private details hidden; an empty vault isn't created", async () => {
  const app = await connectApp();
  await changeVault(app.uid, { kind: "create", fields: { title: "Style", text: "Short answers. [[CLIENT: Acme]]", type: "Preference", collectionId: "general", icon: "pen", color: "violet" } });
  await changeVault(app.uid, { kind: "create", fields: { title: "Chat about MCP", text: "Goal: plan", type: "Session", collectionId: "general", icon: "history", color: "blue" } });
  const style = (await readVault(app.uid)).data.notes.find(n => n.title === "Style")!;
  await changeVault(app.uid, { kind: "star", id: style.id, starred: true });
  await changeVault(app.uid, { kind: "bundle", name: "Daily", noteIds: [style.id], target: "project" });
  const client = await mcpClient(app.tokens.access_token);
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map(t => t.name), ["vault_overview", "search_notes", "get_note", "list_contexts", "get_context", "get_latest_handoff"]);
  assert.ok(tools.every(t => t.annotations?.readOnlyHint === true));
  const text = body(await client.callTool({ name: "vault_overview", arguments: {} }));
  assert.match(text, /- General: 1 note \(1 preference\)/);
  assert.match(text, /- Daily: 1 note, for Claude Project instructions/);
  assert.match(text, /Handoffs: 1\n- Chat about MCP/);
  assert.match(text, /Starred notes: Style/);
  assert.doesNotMatch(text, /Acme/);
  await client.close();
});

/** A vault with two collections, a private detail, an edited saved context and two handoffs. */
async function seeded() {
  const app = await connectApp();
  const uid = app.uid;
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
  return { uid, id, client: await mcpClient(app.tokens.access_token) };
}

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
  assert.match(note, /^# Client project\nType: background, in Work · saved .* UTC · id \S+\n\nWe build the portal for \[CLIENT\] in TypeScript\.$/);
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
  assert.match(body(await (await mcpClient((await connectApp()).tokens.access_token)).callTool({ name: "get_latest_handoff", arguments: {} })), /^No handoffs are saved yet/);
  await client.close();
});

/** A second copy of the app with small limits; tokens from the main app work on it (same PUBLIC_URL and secret). */
async function limitedApp(limits: Config["limits"]) {
  const server = createHttpServer(createApp({ ...config, limits }));
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  after(() => server.close());
  return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
}

test("each person gets a limited number of MCP requests a minute; others are unaffected", async () => {
  const limited = await limitedApp({ mcpPerMinute: 2 });
  const [alice, bob] = [await connectApp(), await connectApp()];
  const call = (token: string) => fetch(limited + "/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer " + token }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  assert.equal((await call(alice.tokens.access_token)).status, 200);
  assert.equal((await call(alice.tokens.access_token)).status, 200);
  const blocked = await call(alice.tokens.access_token);
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json() as { error: string }).error, /Too many requests/);
  assert.equal((await call(bob.tokens.access_token)).status, 200);
});

test("the /connect page's calls are limited per visitor", async () => {
  const limited = await limitedApp({ approvalsPerMinute: 2 });
  const statuses = [];
  for (let i = 0; i < 3; i++) statuses.push((await fetch(limited + "/oauth/request/unknown")).status);
  assert.deepEqual(statuses, [404, 404, 429]);
});

test("new app registrations stop at the daily cap", async () => {
  const today = new Date().toISOString().slice(0, 10);
  const count = ((await firestore().doc("oauthStats/" + today).get()).data()?.registrations as number | undefined) ?? 0;
  const limited = await limitedApp({ registrationsPerDay: count + 1 });
  const register = () => fetch(limited + "/register", json("POST", { client_name: "Bot", redirect_uris: [redirectUri], token_endpoint_auth_method: "none" }));
  assert.equal((await register()).status, 201);
  const refused = await register();
  assert.equal(refused.status, 400);
  assert.equal((await refused.json() as { error: string }).error, "too_many_requests");
});

test("temporary sign-in records carry a deleteAt date for Firestore's TTL clean-up", async () => {
  const { Timestamp } = await import("firebase-admin/firestore");
  const clientId = await registerApp();
  const client = await firestore().doc("oauthClients/" + clientId).get();
  assert.ok(client.get("deleteAt") instanceof Timestamp);
  const { requestId } = await startSignIn(clientId);
  const pending = await firestore().doc("oauthRequests/" + hash(requestId)).get();
  assert.ok(pending.exists);
  assert.ok(pending.get("deleteAt") instanceof Timestamp);
  // Once someone connects with the app, its registration is kept.
  const app = await connectApp();
  assert.equal((await firestore().doc("oauthClients/" + app.clientId).get()).get("deleteAt"), undefined);
  assert.ok((await firestore().collection("oauthSecrets").where("clientId", "==", app.clientId).get()).docs.every(d => d.get("deleteAt") instanceof Timestamp));
});

test("online, only PUBLIC_URL's host is accepted", async () => {
  const server = createHttpServer(createApp({ ...config, publicUrl: new URL("https://mcp.example.test") }, "0.0.0.0"));
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  after(() => server.close());
  const port = (server.address() as AddressInfo).port;
  const statusFor = (host: string) => new Promise<number>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/health", headers: { host } }, res => { res.resume(); resolve(res.statusCode!); });
    req.on("error", reject); req.end();
  });
  assert.equal(await statusFor("mcp.example.test"), 200);
  assert.equal(await statusFor("evil.example"), 403);
  assert.equal(await statusFor("127.0.0.1:" + port), 403);
});

// Phase 6: write tools and prompts.
const readTools = ["vault_overview", "search_notes", "get_note", "list_contexts", "get_context", "get_latest_handoff"];
const writeTools = ["create_note", "remember", "edit_note", "save_handoff", "create_collection", "save_context"];
/** A connected app allowed to create and edit, its MCP client, and helpers to call tools and read the stored vault. */
async function writer() {
  const app = await connectApp({ scopes: ["notes:write"] });
  const client = await mcpClient(app.tokens.access_token);
  const call = async (name: string, args: Record<string, unknown> = {}) => { const r = await client.callTool({ name, arguments: args }); return { text: body(r), error: r.isError === true }; };
  const stored = async () => (await readVault(app.uid)).data;
  return { ...app, client, call, stored };
}

test("without Create and edit only the read tools and the continue prompt are offered", async () => {
  const app = await connectApp();
  const client = await mcpClient(app.tokens.access_token);
  assert.deepEqual((await client.listTools()).tools.map(t => t.name), readTools);
  assert.deepEqual((await client.listPrompts()).prompts.map(p => p.name), ["continue"]);
  await client.close();
});

test("with Create and edit the write tools and the handoff prompt are offered", async () => {
  const { client } = await writer();
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map(t => t.name), [...readTools, ...writeTools]);
  assert.ok(tools.filter(t => writeTools.includes(t.name)).every(t => t.annotations?.readOnlyHint === false));
  assert.equal(tools.find(t => t.name === "edit_note")!.annotations?.destructiveHint, true);
  // Every tool that writes text explains how to mark something private (apps may not pass on the server's instructions).
  for (const name of ["create_note", "remember", "edit_note"]) assert.match(tools.find(t => t.name === name)!.description!, /\[\[male\]\]/);
  assert.deepEqual((await client.listPrompts()).prompts.map(p => p.name), ["continue", "handoff"]);
  const { handoffPrompt } = await import("../../src/lib/vault.ts");
  const prompt = await client.getPrompt({ name: "handoff" });
  const promptText = (prompt.messages[0].content as { text: string }).text;
  assert.ok(promptText.startsWith(handoffPrompt) && promptText.includes("save_handoff"));
  await client.close();
});

test("create_note and remember save new notes, keeping private details hidden from the AI", async () => {
  const w = await writer();
  const made = await w.call("create_note", { title: "Writing style", text: "Short answers for [[CLIENT: Acme]].", type: "preference", starred: true });
  assert.equal(made.error, false);
  assert.match(made.text, /^Saved a new note:\n\n# Writing style\nType: preference, in General · starred/);
  assert.match(made.text, /Short answers for \[CLIENT\]\.$/);
  const first = await w.call("remember", { title: "Prefers metric units", text: "Use kilometres and kilograms." });
  const second = await w.call("remember", { title: "Lives in Pune", text: "Based in [[Pune]]." });
  assert.equal(first.error || second.error, false);
  const vault = await w.stored();
  assert.equal(vault.notes.length, 3, "each remember is its own note");
  assert.ok(vault.notes.every(n => n.collectionId === "general"));
  assert.equal(vault.notes.find(n => n.title === "Lives in Pune")!.text, "Based in [[Pune]].", "the real value is stored for the user");
  assert.equal(vault.notes.find(n => n.title === "Writing style")!.starred, true);
  const unknown = await w.call("create_note", { title: "X", text: "Y", collection: "Holidays" });
  assert.equal(unknown.error, true);
  assert.match(unknown.text, /Collections: General\. Use create_collection/);
  assert.equal((await w.call("create_note", { title: "X", text: "Copy of [PRIVATE]" })).error, true, "placeholders are never saved");
  assert.equal((await w.call("create_note", { title: "", text: "Y" })).error, true);
  assert.equal((await w.stored()).notes.length, 3);
  await w.client.close();
});

test("edit_note changes text without ever touching private details", async () => {
  const w = await writer();
  await w.call("create_note", { title: "About me", text: "Name: Dev\nProjects: [[secret app]]\nCity: Pune\nTools and languages I use: C++." });
  const id = (await w.stored()).notes[0].id;
  const edit = (args: Record<string, unknown>) => w.call("edit_note", { id, ...args });
  // Insert after a line: find the line, replace it with the line plus the new one (a new private detail).
  const inserted = await edit({ find: "Tools and languages I use: C++.", replace_with: "Tools and languages I use: C++.\n[[male]]" });
  assert.equal(inserted.error, false);
  assert.match(inserted.text, /C\+\+\.\n\[PRIVATE\]$/);
  assert.equal((await edit({ append: "Likes tea." })).error, false);
  assert.equal((await edit({ find: "City: Pune", replace_with: "City: Mumbai" })).error, false);
  const refusals = {
    touchesPrivate: await edit({ find: "Projects: [[secret", replace_with: "Projects: x" }),
    placeholderText: await edit({ find: "Projects: [PRIVATE]", replace_with: "Projects: none" }),
    writesPlaceholder: await edit({ append: "Also [PRIVATE]" }),
    rewriteWithPrivate: await edit({ text: "All new text." }),
    twoModes: await edit({ append: "a", text: "b" }),
    missing: await edit({ find: "Not in the note", replace_with: "x" }),
    nothing: await edit({})
  };
  assert.match(refusals.touchesPrivate.text, /touches a private detail/);
  assert.match(refusals.placeholderText.text, /includes a private detail/);
  assert.match(refusals.writesPlaceholder.text, /Don't write placeholders/);
  assert.match(refusals.rewriteWithPrivate.text, /can't be rewritten as a whole/);
  assert.match(refusals.twoModes.text, /only one of/);
  assert.match(refusals.missing.text, /isn't in the note/);
  assert.match(refusals.nothing.text, /Nothing would change/);
  assert.ok(Object.values(refusals).every(r => r.error));
  assert.equal((await w.stored()).notes[0].text, "Name: Dev\nProjects: [[secret app]]\nCity: Mumbai\nTools and languages I use: C++.\n[[male]]\nLikes tea.");
  // Title, type, collection and star; a whole rewrite works for a note without private details.
  await w.call("create_collection", { name: "Work" });
  const moved = await edit({ title: "About Dev", type: "preference", collection: "work", starred: true });
  assert.match(moved.text, /^Saved:\n\n# About Dev\nType: preference, in Work · starred/);
  await w.call("create_note", { title: "Plain", text: "Old text." });
  const plain = (await w.stored()).notes.find(n => n.title === "Plain")!;
  assert.match((await w.call("edit_note", { id: plain.id, text: "New text." })).text, /New text\.$/);
  assert.equal((await w.call("edit_note", { id: "nope", append: "x" })).error, true);
  await w.client.close();
});

test("save_handoff titles from the Goal line, keeps the latest 10 and says which one it removed", async () => {
  const w = await writer();
  const saved = await w.call("save_handoff", { summary: "## Goal\nShip Phase 6\n## Next steps\nWrite tests" });
  assert.match(saved.text, /^Saved the handoff "Ship Phase 6"/);
  for (let i = 1; i <= 10; i++) { await new Promise(r => setTimeout(r, 3)); await w.call("save_handoff", { summary: "Goal: step " + i }); }
  const handoffs = (await w.stored()).notes.filter(n => n.type === "Session");
  assert.equal(handoffs.length, 10);
  assert.ok(!handoffs.some(h => h.title === "Ship Phase 6"));
  const latest = await w.call("get_latest_handoff");
  assert.match(latest.text, /step 10/);
  const eleventh = await w.call("save_handoff", { summary: "Goal: step 11" });
  assert.match(eleventh.text, /the oldest handoff was removed: "step 1"\./);
  await w.client.close();
});

test("create_collection and save_context create, and save_context updates by name", async () => {
  const w = await writer();
  assert.match((await w.call("create_collection", { name: "Health" })).text, /Collections: General, Health\./);
  assert.equal((await w.call("create_collection", { name: "health" })).error, true);
  await w.call("create_note", { title: "Diet", text: "No sugar.", collection: "Health" });
  await w.call("create_note", { title: "Sleep", text: "8 hours." });
  const notes = (await w.stored()).notes;
  const id = (title: string) => notes.find(n => n.title === title)!.id;
  assert.match((await w.call("save_context", { name: "Me", note_ids: [id("Diet")], destination: "project" })).text, /^Saved the context "Me" for Claude Project instructions with 1 note: Diet\.$/);
  const updated = await w.call("save_context", { name: "me", note_ids: [id("Diet"), id("Sleep"), "missing-id"] });
  assert.match(updated.text, /with 2 notes: Diet, Sleep\. 1 id didn't match a note and was left out\.$/);
  const bundles = (await w.stored()).bundles!;
  assert.equal(bundles.length, 1);
  assert.equal(bundles[0].target, "project", "the destination is kept when not given");
  assert.match((await w.call("get_context", { name: "me" })).text, /Diet[\s\S]*Sleep/);
  await w.client.close();
});

test("a connection without Create and edit can't call write tools even by name", async () => {
  const app = await connectApp();
  const client = await mcpClient(app.tokens.access_token);
  const result = await client.callTool({ name: "create_note", arguments: { title: "X", text: "Y" } }).catch(error => ({ isError: true, content: [{ type: "text", text: String(error) }] }));
  assert.equal(result.isError, true);
  assert.equal((await readVault(app.uid)).version, 0);
  await client.close();
});

// Phase 7: AI activity.
test("every change by an AI app is recorded in the person's activity, and can be undone from it", async () => {
  const { Timestamp } = await import("firebase-admin/firestore");
  const w = await writer();
  await w.call("remember", { title: "Prefers dark mode", text: "Dark mode everywhere." });
  const id = (await w.stored()).notes[0].id;
  await w.call("edit_note", { id, append: "[[Even at work]]", starred: true });
  await w.call("edit_note", { id, find: "Not there", replace_with: "x" }); // refused: nothing recorded
  await w.call("get_note", { id }); // reading is never recorded
  const entries = (await firestore().collection("users/" + w.uid + "/activity").orderBy("at").get()).docs.map(d => d.data());
  assert.deepEqual(entries.map(e => [e.tool, e.clientName, e.summary]), [
    ["remember", "Test AI", 'Created note "Prefers dark mode"'],
    ["edit_note", "Test AI", 'Edited note "Prefers dark mode" (text, starred)']
  ]);
  assert.ok(entries.every(e => e.clientId === w.clientId && e.deleteAt instanceof Timestamp && e.deleteAt.toMillis() > Date.now() + 29 * 86_400_000));
  // The website undoes the newest entry first, then the older one: the vault is back to empty.
  await changeVault(w.uid, { kind: "undo", plan: entries[1].plan });
  assert.equal((await w.stored()).notes[0].text, "Dark mode everywhere.");
  assert.equal((await w.stored()).notes[0].starred, false);
  await changeVault(w.uid, { kind: "undo", plan: entries[0].plan });
  assert.equal((await w.stored()).notes.length, 0);
  // Undoing again is refused: the note is gone, so the change no longer matches.
  await assert.rejects(changeVault(w.uid, { kind: "undo", plan: entries[1].plan }), /changed again afterwards/);
  await w.client.close();
});

test("connecting the same app again replaces the older connection; other apps stay", async () => {
  const who = await person();
  const first = await connectApp({ who, newApp: true });
  const other = await (async () => {
    const res = await fetch(url + "/register", json("POST", { client_name: "ChatGPT", redirect_uris: [redirectUri], token_endpoint_auth_method: "none" }));
    const clientId = (await res.json() as { client_id: string }).client_id;
    const { requestId, verifier } = await startSignIn(clientId);
    const code = new URL((await (await approve(requestId, who.idToken)).json() as { redirect: string }).redirect).searchParams.get("code")!;
    return { clientId, tokens: await (await exchange(clientId, code, verifier)).json() as Tokens };
  })();
  // Claude after Disconnect and Connect: a new registration with the same name and redirect address.
  const second = await connectApp({ who, newApp: true });
  assert.notEqual(second.clientId, first.clientId);
  const connections = (await firestore().collection("users/" + who.uid + "/connections").get()).docs.map(d => d.get("clientName")).sort();
  assert.deepEqual(connections, ["ChatGPT", "Test AI"]);
  assert.equal((await callMcp(first.tokens.access_token)).status, 401, "the replaced connection's token stops working");
  assert.equal((await callMcp(second.tokens.access_token)).status, 200);
  assert.equal((await callMcp(other.tokens.access_token)).status, 200);
});
