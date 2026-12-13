# Locked Notes MCP server

A remote [MCP](https://modelcontextprotocol.io) server that lets Claude and ChatGPT work with a person's Locked Notes vault. It shares its rules with the website through `../src/lib/vault.ts` and stores data in the same Firestore document, `vaults/{uid}`.

**Status: Phase 6.** Read and write tools, prompts and OAuth sign-in, deployed to Cloud Run by CI at `https://locked-notes-mcp-103769757649.asia-south1.run.app/mcp`. An activity log with undo (Phase 7) comes later.

## Tools

Private details (`[[value]]` in notes) are always returned as placeholders such as `[PRIVATE]` or `[CLIENT]`, and searching never matches them.

**Read tools** (always offered):

| Tool | What it does |
| --- | --- |
| `vault_overview` | Collections with note counts, saved contexts, recent handoffs, starred notes |
| `search_notes` | Notes by words, collection, type (preference, background, instruction, handoff) or star; newest first |
| `get_note` | One note in full |
| `list_contexts` | Saved contexts with their destinations |
| `get_context` | A saved context exactly as Copy gives it on the website (`savedContextText` in the shared core): formatted for its destination, with the user's edits |
| `get_latest_handoff` | The newest chat handoff, ready to continue, plus older ones |

**Write tools**, offered only when the person allowed **Create and edit** when connecting. There are no delete tools.

| Tool | What it does |
| --- | --- |
| `create_note` | A new note: title, text, type (preference, background, instruction), collection (default: the first), star |
| `remember` | One thing to remember, as its own new note in General; the AI picks the title |
| `edit_note` | Change one note: append, replace a unique piece of text (`find` + `replace_with`), rewrite the whole text, title, type, collection, star |
| `save_handoff` | Save the AI's summary of this chat as a handoff (title from its Goal line; only the latest 10 are kept, and the result names any removed) |
| `create_collection` | A new collection |
| `save_context` | Create a saved context, or replace the notes and destination of the one with that name |

**Private details stay safe when editing.** The AI only sees placeholders, so a rewrite could save `[PRIVATE]` over the real value. Edits therefore never need the hidden values: `find` must appear exactly once and must not touch a private detail, a whole rewrite is refused for notes with private details, and text containing a placeholder is refused. The AI can add new private details as `[[value]]`.

Every change goes through the website's own `applyAction` in a version + 1 transaction (`changeVault` in `src/store.ts`), with the same limits (500 notes, 100 collections, 50 contexts, 768 KiB). The same transaction records it in the person's **AI activity** (`users/{uid}/activity/{id}`: app, tool, summary and a before/after plan, deleted after 30 days), where the website offers **Undo**.

**Name Locked Notes in requests.** AI apps with their own memory (Claude, ChatGPT) usually answer a plain "remember that…" with that memory instead of the `remember` tool. Saying "remember in Locked Notes…" or "save to my Locked Notes vault…" makes them use the tools.

**Prompts**, for apps that show MCP prompts (the Claude app tested in December 2026 didn't, in its + menu or slash commands). Asking in plain words does the same, because the tools carry the same instructions: "Save a handoff of this chat to Locked Notes", "Continue from my latest Locked Notes handoff".

| Prompt | What it does |
| --- | --- |
| `handoff` | Sends the website's handoff prompt: the AI writes the summary in this chat, shows it, and saves it with `save_handoff`. Needs Create and edit. |
| `continue` | Loads the latest handoff with `get_latest_handoff` and carries on from it. |

## Sign-in (OAuth 2.1)

AI apps connect the way the MCP authorization spec describes, so Claude, ChatGPT and Claude Code can add the server by its URL:

1. The app finds the server's metadata (`/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server`), registers itself (`/register`) and opens `/authorize` with PKCE.
2. The server remembers the request and sends the person to the website's **`/connect`** page. They sign in with Google and choose permissions: reading is always included; **create and edit** is on by default; **see private details** is off by default.
3. The page posts the person's Firebase ID token to `/oauth/approve`; the server answers with the app's redirect and a one-time code (5 minutes).
4. The app exchanges the code at `/token` for a 1-hour access token (HS256 JWT signed with `TOKEN_SECRET`) and a refresh token (90 days, replaced on every use, stored only as a hash).

Each person–app pair is one **connection** at `users/{uid}/connections/{clientId}`, listed on the website under Account → Connected apps. Every token carries the connection's version, so **Disconnect** (deleting it), reconnecting or `/revoke` stops older tokens at once. Apps such as Claude register anew when reconnected, so approving a connection also removes the person's older connections with the same app name and redirect address. Other server data (`oauthClients`, `oauthRequests`, `oauthCodes`, `oauthSecrets`, `oauthStats`) has no security rule, so browsers can't reach it. Registration accepts only https redirects, or http on localhost.

| Scope | Granted when | Allows |
| --- | --- | --- |
| `notes:read` | always | the read tools |
| `notes:write` | ticked (default on) | the write tools and the `handoff` prompt |
| `private:read` | not offered on `/connect` (reserved) | nothing yet: no tool reveals private values |

## Run it locally

Needs Node 24+, Java 21 and the Firebase CLI. Everything uses the emulators (demo project), never the live one.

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

`emulator.env` holds the local settings. In production set `PUBLIC_URL` (https), `WEB_ORIGIN`, `TOKEN_SECRET` (32+ random characters) and `TRUST_PROXY=true` behind Cloud Run.

## Checks

```sh
npm run typecheck
npm run build  # bundles src/ into dist/index.js (esbuild), what the container runs
npm test   # starts the Auth and Firestore emulators and runs tests/server.test.ts (full sign-in flow and every tool)
```

## Deploy (Cloud Run)

On every push to `main` that changes `server/` or `src/lib/vault.ts`, the **Deploy MCP server** job in `.github/workflows/ci.yml` builds `server/Dockerfile` (from the repository root), pushes the image to Artifact Registry and deploys the Cloud Run service `locked-notes-mcp` in `asia-south1`, next to the Firestore database. It signs in keylessly as `github-deploy` and runs the service as `mcp-server`. The **Run workflow** button on the Actions tab redeploys by hand.

### Cost protections

Firestore on the Blaze plan bills past the free daily quota instead of stopping, so these keep bots and runaway AI loops cheap:

| Protection | Where |
| --- | --- |
| At most 1 instance, none while idle, CPU only during requests, 30 s timeout, 512 MiB | `gcloud run deploy` flags in ci.yml |
| Per IP: registration 20/hour, authorize 100 and token 50 per 15 minutes | MCP SDK defaults (`trust proxy` makes them see real visitors) |
| Per IP: the /connect page's calls, 30/minute | `limits.approvalsPerMinute` |
| Per person: 60 MCP requests/minute | `limits.mcpPerMinute` |
| 200 new app registrations/day for the whole server | `limits.registrationsPerDay` (`oauthStats/{date}`) |
| Unused registrations removed after a day; expired requests, codes and refresh tokens removed | `deleteAt` + Firestore TTL policies |
| Only the newest 2 images kept | Artifact Registry clean-up policy |
| Budget alerts at 50%, 90% and 100% of ₹500 a month, all services | Cloud Billing budget, alerts only (promotional credits not counted, so the trial credits can't hide spending) |
| Hard cap: Cloud Run pauses at ₹500 a month; the website and Firestore keep running | Cloud Billing budget with spend cap enforcement, Cloud Run only |
| Only `PUBLIC_URL`'s host accepted | `allowedHosts` in `src/app.ts` |

### One-time setup

Upgrade the Firebase project to Blaze and create both budgets first (Billing > Budgets and caps). Then run this in Cloud Shell (Google Cloud console, top right):

```sh
gcloud config set project lockednotes
gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com

# Where images are stored; keep only the newest 2.
gcloud artifacts repositories create locked-notes --repository-format=docker --location=asia-south1
cat > cleanup.json <<'JSON'
[{"name": "keep-newest-2", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": 2}},
 {"name": "delete-the-rest", "action": {"type": "Delete"}, "condition": {"tagState": "ANY"}}]
JSON
gcloud artifacts repositories set-cleanup-policies locked-notes --location=asia-south1 --policy=cleanup.json --no-dry-run

# TOKEN_SECRET: random, generated and stored in one step; nobody needs to see it.
openssl rand -base64 48 | tr -d '\n' | gcloud secrets create mcp-token-secret --data-file=-

# The server's own account: Firestore, checking sign-ins, and reading that one secret.
gcloud iam service-accounts create mcp-server --display-name="Locked Notes MCP server"
RUNTIME=serviceAccount:mcp-server@lockednotes.iam.gserviceaccount.com
gcloud projects add-iam-policy-binding lockednotes --member=$RUNTIME --role=roles/datastore.user
gcloud projects add-iam-policy-binding lockednotes --member=$RUNTIME --role=roles/firebaseauth.viewer
gcloud secrets add-iam-policy-binding mcp-token-secret --member=$RUNTIME --role=roles/secretmanager.secretAccessor

# The deploy account: deploy Cloud Run, push images, and run the service as mcp-server (only that account).
DEPLOY=serviceAccount:github-deploy@lockednotes.iam.gserviceaccount.com
gcloud projects add-iam-policy-binding lockednotes --member=$DEPLOY --role=roles/run.developer
gcloud artifacts repositories add-iam-policy-binding locked-notes --location=asia-south1 --member=$DEPLOY --role=roles/artifactregistry.writer
gcloud iam service-accounts add-iam-policy-binding mcp-server@lockednotes.iam.gserviceaccount.com --member=$DEPLOY --role=roles/iam.serviceAccountUser

# Firestore deletes expired sign-in records by itself.
for group in oauthClients oauthRequests oauthCodes oauthSecrets oauthStats activity; do
  gcloud firestore fields ttls update deleteAt --collection-group=$group --enable-ttl --async
done
```

In GitHub (Settings > Environments > production), set `VITE_MCP_SERVER_URL` to `https://locked-notes-mcp-103769757649.asia-south1.run.app`. Then push. The first deploy creates the service as private, so make it public once (AI apps must reach it; every tool call still needs a sign-in) and re-run the failed **Check it answers** step:

```sh
gcloud run services add-iam-policy-binding locked-notes-mcp --region=asia-south1 --member=allUsers --role=roles/run.invoker
```

## Design

| File | Role |
| --- | --- |
| `src/app.ts` | Express app: `GET /health`, `POST /mcp` (Streamable HTTP, stateless: one MCP server per request), rate limits. Requests with another `Host` header are refused: on localhost (DNS rebinding protection) and online (only `PUBLIC_URL`'s host). |
| `src/tools.ts` | MCP tools. Each reads the caller's uid from the request's auth info, never from tool arguments. |
| `src/store.ts` | Firestore Admin access to `vaults/{uid}`: the website's `applyAction`, a version + 1 transaction and the 768 KiB cap, so changes from the AI and the website never overwrite each other. |
| `src/oauth.ts` | OAuth provider (registration, authorize, codes, tokens, revoke) and the two calls the /connect page makes. |
| `src/config.ts` | Settings from the environment, and the cost limits. |
| `Dockerfile` | Two-stage image: bundle with esbuild, then run `dist/index.js` as the unprivileged `node` user. |
| `src/tokens.ts` | Signed access tokens and hashed random values. |
| `src/auth.ts` | The signed-in uid and permissions from the access token. |
