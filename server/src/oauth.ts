// Sign-in for AI apps (OAuth 2.1, as the MCP authorization spec requires). The SDK's mcpAuthRouter handles discovery,
// client registration, PKCE checks, rate limits and request validation; this file stores the data and makes the decisions.
//
// Flow: an AI app registers (/register) and sends the person to /authorize. We remember the request and send the person to
// the website's /connect page, where they sign in with Google and choose permissions. The page posts their Firebase ID token
// to /oauth/approve; we return the app's redirect with a one-time code, which the app exchanges at /token for a 1-hour
// access token and a refresh token.
//
// Firestore (server-only, the security rules deny all client access):
//   oauthClients/{clientId}            registered apps (removed after a day unless someone connects with it)
//   oauthRequests/{hash(requestId)}    pending sign-ins (10 minutes)
//   oauthCodes/{hash(code)}            one-time codes (5 minutes, deleted when used)
//   oauthSecrets/{hash(refreshToken)}  refresh tokens (90 days, replaced on every use)
//   oauthStats/{YYYY-MM-DD}            registrations that day, for the daily cap
// Each of these has a deleteAt date. Firestore TTL policies on deleteAt remove expired records by themselves
// (within a day or so); expiry is still checked here, so a record waiting for deletion is never accepted.
// Visible to the person on the website (Account > Connected apps), which may delete it to disconnect:
//   users/{uid}/connections/{clientId} one per app; every token carries its version, so disconnecting or reconnecting
//                                      invalidates older tokens at once. Apps such as Claude register anew when
//                                      reconnected, so connecting replaces the person's older connections with the
//                                      same app name and redirect address.
import { Router, type Response } from "express";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import type { AuthorizationParams, OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { OAuthClientInformationFull, OAuthTokenRevocationRequest, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { InvalidClientMetadataError, InvalidGrantError, InvalidScopeError, InvalidTargetError, InvalidTokenError, TooManyRequestsError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { limitsOf, resourceOf, scopes, supportedScopes, type Config } from "./config.ts";
import { firestore } from "./store.ts";
import { hash, randomToken, signAccessToken, verifyAccessToken } from "./tokens.ts";

const minutes = (n: number) => n * 60_000;
const day = 86_400_000;
/** When Firestore's TTL policy may delete a record. */
const deleteAt = (ms: number) => Timestamp.fromMillis(ms);
const accessSeconds = 3600;
const refreshDays = 90;
/** Firestore rejects undefined values. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
const sameUrl = (a: string, b: string) => a.replace(/\/$/, "") === b.replace(/\/$/, "");

type PendingRequest = { clientId: string; clientName: string; redirectUri: string; codeChallenge: string; state: string | null; scopes: string[]; resource: string; expiresAt: number; deleteAt: Timestamp };
type Code = { uid: string; clientId: string; clientName: string; redirectUri: string; codeChallenge: string; scopes: string[]; resource: string; expiresAt: number; deleteAt: Timestamp };
type Secret = { uid: string; clientId: string; version: number; expiresAt: number; deleteAt: Timestamp };
export type Connection = { clientId: string; clientName: string; redirectHost: string; scopes: string[]; createdAt: number; lastUsedAt: number; version: number };

const db = () => firestore();
const connectionRef = (uid: string, clientId: string) => db().collection("users").doc(uid).collection("connections").doc(clientId);
const clientName = (client: OAuthClientInformationFull) => (client.client_name?.trim() || "An AI app").slice(0, 100);

function withParams(uri: string, params: Record<string, string | null>) {
  const url = new URL(uri);
  for (const [key, value] of Object.entries(params)) if (value !== null) url.searchParams.set(key, value);
  return url.href;
}

export class FirestoreOAuthProvider implements OAuthServerProvider {
  constructor(private config: Config) {}
  private get resource() { return resourceOf(this.config).href; }

  readonly clientsStore: OAuthRegisteredClientsStore = {
    getClient: async clientId => {
      if (!/^[\w-]{1,100}$/.test(clientId)) return undefined;
      const snapshot = await db().collection("oauthClients").doc(clientId).get();
      if (!snapshot.exists) return undefined;
      const { deleteAt: _, ...client } = snapshot.data()!;
      return client as OAuthClientInformationFull;
    },
    registerClient: async client => {
      // Only https redirects, or loopback http for apps on the person's own computer (such as Claude Code).
      for (const uri of client.redirect_uris) {
        const url = new URL(uri);
        if (!(url.protocol === "https:" || (url.protocol === "http:" && loopback.has(url.hostname)))) throw new InvalidClientMetadataError("redirect_uris must use https (or http on localhost).");
      }
      const full = plain({ ...client, client_name: clientName(client as OAuthClientInformationFull) }) as OAuthClientInformationFull;
      // A daily cap for the whole server, so bots can't fill Firestore with registrations.
      const today = new Date().toISOString().slice(0, 10);
      const statsRef = db().collection("oauthStats").doc(today);
      await db().runTransaction(async tx => {
        const count = ((await tx.get(statsRef)).data()?.registrations as number | undefined) ?? 0;
        if (count >= limitsOf(this.config).registrationsPerDay) throw new TooManyRequestsError("Too many new apps today. Try again tomorrow.");
        tx.set(statsRef, { registrations: count + 1, deleteAt: deleteAt(Date.now() + 2 * day) });
        // Removed after a day unless someone connects with it (see exchangeAuthorizationCode).
        tx.set(db().collection("oauthClients").doc(full.client_id), { ...full, deleteAt: deleteAt(Date.now() + day) });
      });
      return full;
    }
  };

  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response) {
    if (params.resource && !sameUrl(params.resource.href, this.resource)) {
      res.redirect(302, withParams(params.redirectUri, { error: "invalid_target", error_description: "Unknown resource.", state: params.state ?? null }));
      return;
    }
    const id = randomToken();
    const request: PendingRequest = {
      clientId: client.client_id, clientName: clientName(client), redirectUri: params.redirectUri, codeChallenge: params.codeChallenge,
      state: params.state ?? null, scopes: (params.scopes ?? []).filter(s => supportedScopes.includes(s)), resource: this.resource,
      expiresAt: Date.now() + minutes(10), deleteAt: deleteAt(Date.now() + minutes(10))
    };
    await db().collection("oauthRequests").doc(hash(id)).set(request);
    res.redirect(302, this.config.webOrigin + "/connect?request=" + encodeURIComponent(id));
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, code: string) {
    const snapshot = await db().collection("oauthCodes").doc(hash(code)).get();
    const data = snapshot.data() as Code | undefined;
    if (!data || data.clientId !== client.client_id || data.expiresAt < Date.now()) throw new InvalidGrantError("Invalid or expired authorization code.");
    return data.codeChallenge;
  }

  async exchangeAuthorizationCode(client: OAuthClientInformationFull, code: string, _verifier?: string, redirectUri?: string, resource?: URL): Promise<OAuthTokens> {
    const codeRef = db().collection("oauthCodes").doc(hash(code));
    return db().runTransaction(async tx => {
      const data = (await tx.get(codeRef)).data() as Code | undefined;
      if (!data || data.clientId !== client.client_id || data.expiresAt < Date.now()) throw new InvalidGrantError("Invalid or expired authorization code.");
      if (redirectUri !== undefined && redirectUri !== data.redirectUri) throw new InvalidGrantError("redirect_uri does not match.");
      if (resource && !sameUrl(resource.href, data.resource)) throw new InvalidTargetError("Unknown resource.");
      const ref = connectionRef(data.uid, client.client_id);
      const existing = (await tx.get(ref)).data() as Connection | undefined;
      const redirectHost = new URL(data.redirectUri).host;
      // The same app connected again under a new registration (e.g. Claude after Disconnect and Connect): its older
      // connections are replaced, so their tokens stop working and Connected apps lists it once.
      const replaced = (await tx.get(ref.parent)).docs.filter(d => d.id !== client.client_id
        && d.get("clientName") === data.clientName && d.get("redirectHost") === redirectHost);
      const now = Date.now();
      const connection: Connection = {
        clientId: client.client_id, clientName: data.clientName, redirectHost, scopes: data.scopes,
        createdAt: existing?.createdAt ?? now, lastUsedAt: now, version: (existing?.version ?? 0) + 1
      };
      tx.delete(codeRef);
      for (const old of replaced) tx.delete(old.ref);
      tx.set(ref, connection);
      // Someone connected with this app, so keep its registration.
      tx.update(db().collection("oauthClients").doc(client.client_id), { deleteAt: FieldValue.delete() });
      return this.issue(tx, data.uid, connection, data.scopes);
    });
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string, requested?: string[], resource?: URL): Promise<OAuthTokens> {
    if (resource && !sameUrl(resource.href, this.resource)) throw new InvalidTargetError("Unknown resource.");
    const secretRef = db().collection("oauthSecrets").doc(hash(refreshToken));
    return db().runTransaction(async tx => {
      const secret = (await tx.get(secretRef)).data() as Secret | undefined;
      if (!secret || secret.clientId !== client.client_id || secret.expiresAt < Date.now()) throw new InvalidGrantError("Invalid or expired refresh token.");
      const ref = connectionRef(secret.uid, client.client_id);
      const connection = (await tx.get(ref)).data() as Connection | undefined;
      if (!connection || connection.version !== secret.version) throw new InvalidGrantError("This app was disconnected. Connect it again.");
      if (requested?.some(s => !connection.scopes.includes(s))) throw new InvalidScopeError("Those permissions weren't granted.");
      tx.delete(secretRef);
      tx.update(ref, { lastUsedAt: Date.now() });
      return this.issue(tx, secret.uid, connection, requested?.length ? requested : connection.scopes);
    });
  }

  /** A new access token and refresh token for a connection (inside the caller's transaction). */
  private issue(tx: FirebaseFirestore.Transaction, uid: string, connection: Connection, granted: string[]): OAuthTokens {
    const now = Math.floor(Date.now() / 1000);
    const scope = granted.join(" ");
    const access_token = signAccessToken({ iss: this.config.publicUrl.href, aud: this.resource, sub: uid, client_id: connection.clientId, scope, ver: connection.version, iat: now, exp: now + accessSeconds }, this.config.tokenSecret);
    const refresh_token = randomToken();
    const expiresAt = Date.now() + refreshDays * day;
    const secret: Secret = { uid, clientId: connection.clientId, version: connection.version, expiresAt, deleteAt: deleteAt(expiresAt) };
    tx.set(db().collection("oauthSecrets").doc(hash(refresh_token)), secret);
    return { access_token, token_type: "bearer", expires_in: accessSeconds, refresh_token, scope };
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const claims = verifyAccessToken(token, this.config.tokenSecret, { iss: this.config.publicUrl.href, aud: this.resource });
    if (!claims) throw new InvalidTokenError("Invalid or expired access token.");
    const connection = (await connectionRef(claims.sub, claims.client_id).get()).data() as Connection | undefined;
    if (!connection || connection.version !== claims.ver) throw new InvalidTokenError("This app was disconnected. Connect it again.");
    return { token, clientId: claims.client_id, scopes: claims.scope.split(" ").filter(Boolean), expiresAt: claims.exp, resource: new URL(claims.aud), extra: { uid: claims.sub, clientName: connection.clientName } };
  }

  /** Revoking either token disconnects the app. Unknown tokens are ignored, as the standard asks. */
  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest) {
    const claims = verifyAccessToken(request.token, this.config.tokenSecret, { iss: this.config.publicUrl.href, aud: this.resource });
    if (claims) { if (claims.client_id === client.client_id) await connectionRef(claims.sub, client.client_id).delete(); return; }
    const secretRef = db().collection("oauthSecrets").doc(hash(request.token));
    const secret = (await secretRef.get()).data() as Secret | undefined;
    if (secret && secret.clientId === client.client_id) { await connectionRef(secret.uid, client.client_id).delete(); await secretRef.delete(); }
  }
}

const approval = z.object({ request: z.string().min(1).max(100), approve: z.boolean(), scopes: z.array(z.string().max(40)).max(10).default([]) });
const expired = "This connection request has expired or was already used. Start connecting again from your AI app.";

/** The two calls the website's /connect page makes. Only the website's origin may call them from a browser. */
export function approvalRouter(config: Config) {
  const router = Router();
  router.use("/oauth", (req, res, next) => {
    if (req.headers.origin === config.webOrigin) res.set({ "Access-Control-Allow-Origin": config.webOrigin, "Vary": "Origin", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "content-type, authorization", "Access-Control-Max-Age": "600" });
    if (req.method === "OPTIONS") { res.sendStatus(204); return; }
    res.set("Cache-Control", "no-store");
    next();
  });

  // Who is asking: shown on the consent screen.
  router.get("/oauth/request/:id", async (req, res) => {
    const data = (await db().collection("oauthRequests").doc(hash(req.params.id)).get()).data() as PendingRequest | undefined;
    if (!data || data.expiresAt < Date.now()) { res.status(404).json({ error: expired }); return; }
    res.json({ clientName: data.clientName, redirectHost: new URL(data.redirectUri).host, scopes: data.scopes });
  });

  // The person's answer, with their Firebase ID token. Returns where to send the browser next.
  router.post("/oauth/approve", async (req, res) => {
    const body = approval.safeParse(req.body);
    const idToken = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    if (!body.success || !idToken) { res.status(400).json({ error: "Invalid request." }); return; }
    let uid: string;
    try { uid = (await getAuth().verifyIdToken(idToken, true)).uid; }
    catch { res.status(401).json({ error: "Please sign in again." }); return; }
    const requestRef = db().collection("oauthRequests").doc(hash(body.data.request));
    const result = await db().runTransaction(async tx => {
      const data = (await tx.get(requestRef)).data() as PendingRequest | undefined;
      if (!data || data.expiresAt < Date.now()) return null;
      tx.delete(requestRef);
      if (!body.data.approve) return withParams(data.redirectUri, { error: "access_denied", error_description: "The person declined.", state: data.state });
      // Reading is always included; writing and private details only if the person ticked them.
      const granted = [scopes.read, ...[scopes.write, scopes.privateRead].filter(s => body.data.scopes.includes(s))];
      const code = randomToken();
      const expiresAt = Date.now() + minutes(5);
      const stored: Code = { uid, clientId: data.clientId, clientName: data.clientName, redirectUri: data.redirectUri, codeChallenge: data.codeChallenge, scopes: granted, resource: data.resource, expiresAt, deleteAt: deleteAt(expiresAt) };
      tx.set(db().collection("oauthCodes").doc(hash(code)), stored);
      return withParams(data.redirectUri, { code, state: data.state });
    });
    if (!result) { res.status(410).json({ error: expired }); return; }
    res.json({ redirect: result });
  });
  return router;
}
