# Locked Notes MCP server

A remote [MCP](https://modelcontextprotocol.io) server that lets Claude and ChatGPT work with a person's Locked Notes vault. It shares its rules with the website through `../src/lib/vault.ts` and stores data in the same Firestore document, `vaults/{uid}`.

**Status: Phase 4.** Read tools and OAuth sign-in work locally against the Firebase emulators. Deployment to Cloud Run (Phase 5) and write tools (Phase 6) come later.

## Tools

All tools are read-only so far. Private details (`[[value]]` in notes) are always returned as placeholders such as `[PRIVATE]` or `[CLIENT]`, and searching never matches them.

| Tool | What it does |
| --- | --- |
| `vault_overview` | Collections with note counts, saved contexts, recent handoffs, starred notes |
| `search_notes` | Notes by words, collection, type (preference, background, instruction, handoff) or star; newest first |
| `get_note` | One note in full |
| `list_contexts` | Saved contexts with their destinations |
| `get_context` | A saved context exactly as Copy gives it on the website (`savedContextText` in the shared core): formatted for its destination, with the user's edits |
| `get_latest_handoff` | The newest chat handoff, ready to continue, plus older ones |

## Sign-in (OAuth 2.1)

AI apps connect the way the MCP authorization spec describes, so Claude, ChatGPT and Claude Code can add the server by its URL:

1. The app finds the server's metadata (`/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server`), registers itself (`/register`) and opens `/authorize` with PKCE.
2. The server remembers the request and sends the person to the website's **`/connect`** page. They sign in with Google and choose permissions: reading is always included; **create and edit** is on by default; **see private details** is off by default.
3. The page posts the person's Firebase ID token to `/oauth/approve`; the server answers with the app's redirect and a one-time code (5 minutes).
4. The app exchanges the code at `/token` for a 1-hour access token (HS256 JWT signed with `TOKEN_SECRET`) and a refresh token (90 days, replaced on every use, stored only as a hash).

Each person–app pair is one **connection** at `users/{uid}/connections/{clientId}`, listed on the website under Account → Connected apps. Every token carries the connection's version, so **Disconnect** (deleting it), reconnecting or `/revoke` stops older tokens at once. Other server data (`oauthClients`, `oauthRequests`, `oauthCodes`, `oauthSecrets`) has no security rule, so browsers can't reach it. Registration accepts only https redirects, or http on localhost.

| Scope | Granted when | Allows |
| --- | --- | --- |
| `notes:read` | always | the read tools |
| `notes:write` | ticked (default on) | create and edit tools (Phase 6) |
| `private:read` | ticked (default off) | real private values, only when a tool asks (later) |

## Run it locally

Needs Node 22+, Java 21 and the Firebase CLI. Everything uses the emulators (demo project), never the live one.

```sh
# terminal 1, project root: Auth and Firestore emulators
firebase emulators:start --only auth,firestore --project demo-locked-notes
# terminal 2, project root: the website in emulator mode (sign in and approve on http://localhost:5173)
npm run dev:emulators
# terminal 3, server/: the MCP server on http://127.0.0.1:8787/mcp
npm install
npm run dev
```

Then add the server to an MCP client, for example Claude Code: `claude mcp add --transport http locked-notes-local http://127.0.0.1:8787/mcp`. It opens the sign-in in your browser. Notes you write on the local website (same emulator account) are what the AI sees.

`emulator.env` holds the local settings. In production set `PUBLIC_URL`, `WEB_ORIGIN` and `TOKEN_SECRET` (32+ random characters).

## Checks

```sh
npm run typecheck
npm test   # starts the Auth and Firestore emulators and runs tests/server.test.ts (full sign-in flow and every tool)
```

## Design

| File | Role |
| --- | --- |
| `src/app.ts` | Express app: `GET /health`, `POST /mcp` (Streamable HTTP, stateless: one MCP server per request). On localhost, requests with another `Host` header are refused (DNS rebinding protection). |
| `src/tools.ts` | MCP tools. Each reads the caller's uid from the request's auth info, never from tool arguments. |
| `src/store.ts` | Firestore Admin access to `vaults/{uid}`: the website's `applyAction`, a version + 1 transaction and the 768 KiB cap, so changes from the AI and the website never overwrite each other. |
| `src/oauth.ts` | OAuth provider (registration, authorize, codes, tokens, revoke) and the two calls the /connect page makes. |
| `src/tokens.ts` | Signed access tokens and hashed random values. |
| `src/auth.ts` | The signed-in uid and permissions from the access token. |
