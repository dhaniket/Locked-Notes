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
const config: Config = { publicUrl: new URL(url), webOrigin: "http://localhost:5173", tokenSecret: "test-only-secret-that-is-long-enough-123" };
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
/** The whole flow: register, authorize, approve on the website, exchange the code. */
async function connectApp(options: { scopes?: string[]; who?: Awaited<ReturnType<typeof person>> } = {}) {
  const who = options.who ?? await person();
  const clientId = await registerApp();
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
