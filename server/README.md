# Locked Notes MCP server

A remote [MCP](https://modelcontextprotocol.io) server that lets Claude and ChatGPT work with a person's Locked Notes vault. It shares its rules with the website through `../src/lib/vault.ts` and stores data in the same Firestore document, `vaults/{uid}`.

**Status: Phase 2.** Runs locally against the Firestore emulator only, with a local test user instead of sign-in. OAuth sign-in (Phase 4) and deployment to Cloud Run (Phase 5) come later.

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

## Run it locally

Needs Node 22+, Java 21 and the Firebase CLI (for the emulator). From `server/`:

```sh
npm install
# terminal 1: the Firestore emulator (from the project root, demo project, never the live one)
firebase emulators:start --only firestore --project demo-locked-notes
# terminal 2: sample data for the test user, then the server on http://127.0.0.1:8787/mcp
npm run seed
npm run dev
# terminal 3: MCP Inspector; connect with transport "Streamable HTTP" and URL http://127.0.0.1:8787/mcp
npm run inspect
```

`emulator.env` holds the local settings. Requests act as `DEV_USER_ID` and are refused unless `FIRESTORE_EMULATOR_HOST` is set, so this mode can never open a real vault.

## Checks

```sh
npm run typecheck
npm test   # starts the Firestore emulator and runs tests/server.test.ts
```

## Design

| File | Role |
| --- | --- |
| `src/app.ts` | Express app: `GET /health`, `POST /mcp` (Streamable HTTP, stateless: one MCP server per request). On localhost, requests with another `Host` header are refused (DNS rebinding protection). |
| `src/tools.ts` | MCP tools. Each reads the caller's uid from the request's auth info, never from tool arguments. |
| `src/store.ts` | Firestore Admin access to `vaults/{uid}`: the website's `applyAction`, a version + 1 transaction and the 768 KiB cap, so changes from the AI and the website never overwrite each other. |
| `src/auth.ts` | Phase 1 stand-in for sign-in (emulator only). |
