# Locked Notes MCP server

A remote [MCP](https://modelcontextprotocol.io) server that lets Claude and ChatGPT work with a person's Locked Notes vault. It shares its rules with the website through `../src/lib/vault.ts` and stores data in the same Firestore document, `vaults/{uid}`.

**Status: Phase 5.** Read tools and OAuth sign-in, deployed to Cloud Run by CI at `https://locked-notes-mcp-103769757649.asia-south1.run.app/mcp`. Write tools (Phase 6) come later.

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

Each person–app pair is one **connection** at `users/{uid}/connections/{clientId}`, listed on the website under Account → Connected apps. Every token carries the connection's version, so **Disconnect** (deleting it), reconnecting or `/revoke` stops older tokens at once. Other server data (`oauthClients`, `oauthRequests`, `oauthCodes`, `oauthSecrets`, `oauthStats`) has no security rule, so browsers can't reach it. Registration accepts only https redirects, or http on localhost.

| Scope | Granted when | Allows |
| --- | --- | --- |
| `notes:read` | always | the read tools |
| `notes:write` | ticked (default on) | create and edit tools (Phase 6) |
| `private:read` | ticked (default off) | real private values, only when a tool asks (later) |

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
for group in oauthClients oauthRequests oauthCodes oauthSecrets oauthStats; do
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
