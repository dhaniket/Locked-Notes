# Locked Notes

[![CI/CD](https://github.com/dhaniket/Locked-Notes/actions/workflows/ci.yml/badge.svg)](https://github.com/dhaniket/Locked-Notes/actions/workflows/ci.yml)
[![M8ven Score](https://m8ven.ai/badge/mcp/dhaniket-locked-notes-dcue8d?v=a1cf656d18a54e7ce073ef7f368550fc)](https://m8ven.ai/mcp/dhaniket-locked-notes-dcue8d?s=readme)

**Your personal vault of context for AI chats.** Save the preferences, background and instructions you keep retyping, then bring them into any AI chat: copy them from the website into ChatGPT, Claude, Gemini or any other assistant, or connect an AI app that supports MCP so it can read and update your vault directly.

**Live:** [lockednotes.web.app](https://lockednotes.web.app) · **MCP server:** `https://locked-notes-mcp-103769757649.asia-south1.run.app/mcp`

## What it does

- **Notes in collections.** Write notes as preferences, background or instructions, group them in collections, search and star them. Templates help with the first ones.
- **Build context.** Pick notes and copy them formatted for where they go: a new chat, Claude Project instructions, ChatGPT custom instructions, or a `CLAUDE.md` / `AGENTS.md` file. Edit the preview, then save the selection as a named **saved context**.
- **Private details.** Wrap anything in `[[ ]]`, such as `[[Acme Corp]]` or `[[CLIENT: Acme Corp]]`, and it is copied as `[PRIVATE]` or `[CLIENT]`. AI apps only ever see the placeholder.
- **Chat handoffs.** When a chat gets long, save a summary (goal, decisions, current state, next steps) and continue in a new chat. The 10 latest are kept.
- **Use it from your AI app.** Connect Locked Notes to any AI app that supports MCP connectors (such as Claude or ChatGPT) and ask in plain words: "what's in my Locked Notes vault?", "add this to my About me note", "save a handoff of this chat to Locked Notes".
- **Stay in control.** See and disconnect connected AI apps, review everything an AI changed in the last 30 days and **undo** it, export or import your vault, or delete all your data.

Use it as a guest (notes stay in the browser tab) or sign in with Google for a private vault on every device. Anything written as a guest moves into your account when you sign in.

## Use it with your AI app

**Any AI chat, by copy and paste.** Select notes, choose **Build context**, pick the destination and copy. It works with every assistant, with nothing to connect.

**Connected directly, through MCP.** Locked Notes is a remote MCP server with standard OAuth sign-in, so any AI app that can add a custom MCP connector by URL can use it. It has been tested with Claude; the menu names below differ a little between apps.

1. In your AI app, add a **custom connector** (in Claude: Settings → Connectors → Add custom connector; in ChatGPT: a custom connector in the connectors settings, which may need developer mode). Name it Locked Notes and enter the MCP server URL above.
2. Click **Connect**. The app sends you to **lockednotes.web.app/connect**: sign in with Google and choose what the app may do. Reading is always included. **Create and edit** is on by default.
3. In a chat, turn Locked Notes on in the tools menu and ask away. The app asks before each change.

| Try | The app uses |
| --- | --- |
| "What's in my Locked Notes vault?" | `vault_overview` |
| "Find my notes about TypeScript" | `search_notes`, `get_note` |
| "Load my saved context Work" | `get_context` |
| "Continue from my latest Locked Notes handoff" | `get_latest_handoff` |
| "Remember in Locked Notes that I prefer metric units" | `remember` |
| "After the 4th line of About me, add 'male' as private" | `edit_note` |
| "Save a handoff of this chat to Locked Notes" | `save_handoff` |

**Say "Locked Notes".** Many AI apps, including Claude and ChatGPT, have their own built-in memory, and a plain "remember that…" usually goes there instead of your vault. Naming Locked Notes makes the app use it. If you don't use the app's own memory, you can turn it off in that app's settings.

On the website, **Account → Connected apps** lists connected apps with **Disconnect** (it stops them at once), and **Account → Open AI activity** lists every change an AI app made, with **Undo**.

## How it works

```mermaid
flowchart LR
  Browser["Browser<br/>React app"] -- "Google sign-in" --> Auth["Firebase Auth"]
  Browser -- "owner-only rules,<br/>App Check" --> DB[("Cloud Firestore")]
  Hosting["Firebase Hosting"] -- "serves" --> Browser
  Claude["Claude or another<br/>MCP client"] -- "MCP over HTTPS<br/>OAuth 2.1 token" --> Server["MCP server<br/>Node.js on Cloud Run"]
  Server -- "Admin SDK,<br/>one person's data per token" --> DB
  Server -. "sign-in and consent<br/>on /connect" .-> Browser
  CI["GitHub Actions"] -- "tests, then deploy" --> Hosting
  CI -- "tests, then deploy" --> Server
```

| Data | Where | Who can reach it |
| --- | --- | --- |
| A person's vault (notes, collections, saved contexts) | `vaults/{uid}`, one versioned document | The owner, from the website (security rules); the MCP server for the signed-in person |
| Connected AI apps | `users/{uid}/connections/{clientId}` | Written by the server; the owner can read and delete (Disconnect) |
| AI activity | `users/{uid}/activity/{id}`, kept 30 days | Written by the server; the owner can read, delete and mark an entry undone |
| OAuth clients, requests, codes, refresh tokens | `oauthClients`, `oauthRequests`, `oauthCodes`, `oauthSecrets`, `oauthStats` | Server only: no security rule, so browsers can't reach them |

**Design decisions**

- **One shared core.** `src/lib/vault.ts` holds the data model, Zod validation and every change (`applyAction`). The website and the MCP server both use it, so a note edited by Claude follows exactly the same rules and limits as one edited on the site.
- **Optimistic concurrency.** Every save is a Firestore transaction that raises the vault's version by exactly 1, and the rules enforce that. A change made in another tab, or by an AI app at the same moment, is never silently overwritten.
- **OAuth 2.1 for AI apps.** The server is its own authorization server, with discovery, dynamic client registration, PKCE, scoped consent on the website, 1-hour signed access tokens and rotating refresh tokens stored only as hashes. Each token is bound to a versioned connection, so Disconnect, reconnecting or revoking stops older tokens at once.
- **Private details stay private.** AI apps see placeholders, and searching never matches hidden values. Edits never need them: a replacement must not touch a private part, a whole rewrite is refused for notes that have one, and writing a placeholder back is refused.
- **Audit log with conflict-safe undo.** Each AI change records what it touched, before and after, in the same transaction as the change. Undo restores exactly that and refuses if any of it has changed since.
- **Cost controls.** Per-person and per-IP rate limits, a daily cap on app registrations, Firestore TTL clean-up of expired records, at most one Cloud Run instance, a Cloud Run spend cap and budget alerts.

## Tech stack

| Area | Technologies |
| --- | --- |
| Website | React 19, TypeScript, Vite, lucide-react |
| Backend | Node.js 24, TypeScript, Express 5, MCP TypeScript SDK (Streamable HTTP), firebase-admin, Zod, esbuild, Docker |
| Data and identity | Cloud Firestore, Firebase Authentication (Google), App Check (reCAPTCHA Enterprise) |
| Hosting and delivery | Firebase Hosting, Google Cloud Run, Artifact Registry, Secret Manager, GitHub Actions with Workload Identity Federation |
| Testing | Node's test runner, Firebase Auth and Firestore emulators |

## Project layout

| Path | Contents |
| --- | --- |
| `src/` | The website: `workspace.tsx` (main screen), `dialogs.tsx` (editor, builder, handoff, account, AI activity), `connect.tsx` (AI app consent page) |
| `src/lib/vault.ts` | The shared core: data model, validation, changes, formatting, private details, merge, undo |
| `src/lib/storage.ts`, `src/lib/firebase.ts` | Firestore and Firebase Auth for the website |
| `server/` | The MCP server for AI apps: tools, OAuth, Firestore access, Dockerfile ([server/README.md](server/README.md)) |
| `tests/` | Core unit tests and the Firestore rules test |
| `firestore.rules`, `firebase.json` | Security rules; Hosting config with security headers (CSP and others) |
| `.github/workflows/ci.yml` | CI/CD |

## Security

- **Firestore rules:** only the owner reads or changes their vault. Writes must raise the version by 1 and keep the vault's shape and size bounds. Listing all vaults is denied.
- **App Check** is enforced, so only the real website can use the Firebase project. The browser API key is restricted.
- **Headers:** a strict Content-Security-Policy, Permissions-Policy, X-Frame-Options and others (`firebase.json`).
- **The MCP server** accepts only its own host name and requires a valid token on every call. Write tools exist only for connections allowed to create and edit, and there are no delete tools.
- **Delete my data** deletes the vault, connected apps and AI activity, then the sign-in.
- **No secrets in the repository.** Deploys are keyless, and the server's token secret lives in Secret Manager.

## Testing and CI/CD

`.github/workflows/ci.yml` runs on every push to `main` and every pull request:

| Job | What it checks |
| --- | --- |
| Website tests and build | Core unit tests (`npm test`), then type check and production build |
| MCP server tests | Type check, bundle, then the full OAuth flow, every tool, the limits and AI activity against the Auth and Firestore emulators |
| Firestore rules tests | Who can read and change what, including connected apps, AI activity, undo and Delete my data (`tests/firebase.emulator.mjs`) |

The checks use only the `demo-locked-notes` emulator project, so they need no secrets and never touch live data. When all three pass on `main`:

- **Deploy website** builds a fresh `dist/` and deploys Firebase Hosting.
- **Deploy MCP server** builds `server/Dockerfile`, pushes it to Artifact Registry and deploys Cloud Run (`asia-south1`). It only runs when `server/` or `src/lib/vault.ts` changed, or by hand with **Run workflow**.

Firestore rules are deployed by hand on purpose: `firebase deploy --only firestore:rules`.

## Development

### Run the website

Use Node.js 24 (24.12 or newer).

```powershell
git clone https://github.com/dhaniket/Locked-Notes.git
cd Locked-Notes
npm ci
npm run dev
```

Open the local URL Vite prints. Without Firebase settings you use the site as a guest. `AGENTS.md` has guidance for AI coding agents working on this repository.

### Connect your own Firebase project

1. Create a Firebase project and register a **Web app** (Project settings). Copy its web configuration.
2. In Authentication → Sign-in method, enable **Google**. Under Authorized domains, keep **localhost**, and use localhost in the browser.
3. Create the default Cloud Firestore database and publish `firestore.rules` (Firestore → Rules, or `firebase deploy --only firestore:rules`).
4. Copy `.env.example` to `.env.local` and fill in the four `VITE_FIREBASE_*` values. They are public browser identifiers, not secrets. For App Check, also set `VITE_RECAPTCHA_SITE_KEY`, and for local use a registered `VITE_APPCHECK_DEBUG_TOKEN` (never commit it).
5. Restart the dev server and sign in with Google.

### Run everything locally on the emulators

With Java 21+ and the Firebase CLI (tested with 15.39.0), nothing touches a real project:

```powershell
firebase emulators:start --only "auth,firestore" --project demo-locked-notes   # terminal 1
npm run dev:emulators                                                          # terminal 2: the website
cd server; npm install; npm run dev                                            # terminal 3: the MCP server
```

Sign in on the local site with the simulated Google provider. To try the server from an AI app on the same computer, for example Claude Code: `claude mcp add --transport http locked-notes-local http://127.0.0.1:8787/mcp`.

### Checks

```powershell
npm test                 # core unit tests
npm run build            # type check and production build (dist/)
firebase emulators:exec --only "auth,firestore" --project demo-locked-notes "node tests/firebase.emulator.mjs"   # rules test
cd server; npm run typecheck; npm test   # server tests (start their own emulators)
```

### Deploying

Pushing to `main` deploys through CI. For a manual website deploy, **build first**, because `firebase deploy` uploads `dist/` as it is: `npm run build`, then `firebase deploy --only hosting`.

One-time CI setup, in the GitHub repository under **Settings → Environments → `production`** (deployment branches: `main` only):

- **Variables:** `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_RECAPTCHA_SITE_KEY`, `VITE_MCP_SERVER_URL`, optionally `VITE_FIREBASE_MEASUREMENT_ID` (usage stats, only after a visitor allows them), plus `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_SERVICE_ACCOUNT` for keyless sign-in. None of them are secrets. Never add the App Check debug token.
- **Google Cloud:** a `github` Workload Identity pool whose OIDC provider trusts `https://token.actions.githubusercontent.com` with the condition `assertion.repository == 'dhaniket/Locked-Notes' && assertion.ref == 'refs/heads/main'`, and a `github-deploy` service account it may impersonate, with Firebase Hosting Admin, Firebase Viewer and the Cloud Run deploy roles. The server's own setup (Artifact Registry, Secret Manager, its runtime account, TTL policies, budgets) is in [server/README.md](server/README.md#deploy-cloud-run).

## Features in detail

- **Saved contexts** remember their notes, order, destination and any preview edits. They reference notes, so editing a note updates every context that uses it. Preview edits are carried over by a line-based merge when notes are added or removed.
- **Destinations** format context as a chat message, Claude Project instructions, ChatGPT custom instructions (with a 1,500-character check), or a downloadable `CLAUDE.md` or `AGENTS.md`.
- **Private details** are hidden by default in the builder, including in preview edits and in values changed while they were shown.
- **Handoffs** have their own sidebar section and show no collection. A handoff without a title is named from its Goal line. Saving an 11th removes the oldest, but a note whose type was changed away from Handoff is never removed, and imports never remove any.
- **Collections** can be renamed, recolored or deleted. Deleting moves their notes to another collection or deletes them, and the last collection can't be deleted.
- **Guest carry-over and Import from file** use one merge (`mergeVault`). New notes, collections and saved contexts are added and nothing is replaced. Identical notes are skipped, and a taken context name becomes "Name (2)". Export vault writes readable JSON, so export plus import also works as a backup and restore.
- **Safer editing:** dialogs ask before discarding unsaved changes, and an editor refuses to save over a newer version of a note.
- **Sign-in** uses a Google pop-up, with a same-tab redirect fallback for phone and in-app browsers.
- **Limits:** 500 notes, 100 collections, 50 saved contexts and 768 KiB per vault.

## Limitations

- A vault is a single Firestore document, which keeps saving simple and atomic but caps its size. A larger or collaborative product would store notes as separate documents.
- Security rules check ownership, versions and the vault's overall shape, not every field of every note. Zod validation in the shared core covers that for the website and the server, but it isn't a security boundary.
- Notes are access-controlled and encrypted at rest by Google, not end-to-end encrypted.
- AI apps never see the real values of private details; they only see placeholders. The server reserves a `private:read` scope for this, but the website doesn't offer it.
- The website doesn't refresh by itself after an AI app changes the vault. Reload to see the change.
- AI apps without MCP prompt support (including the Claude app tested in December 2026) don't show the `handoff` and `continue` prompts. Asking in plain words works the same.

## Dependency notes

Direct dependencies are pinned, and the lockfiles record exact versions. The npm script policy skips Firebase's install-time config discovery (the app passes its config explicitly) and protobufjs's optional version notifier. The Firestore SDK's transitive gRPC dependency is pinned to 1.14.7 by an override, because the version it resolved on its own was flagged by npm audit. Recheck that override when upgrading Firebase.
