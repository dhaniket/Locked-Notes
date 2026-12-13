# Locked Notes

A personal workspace for notes, preferences and instructions you want to reuse in AI chats. Organize notes by collection, search and star them, then use **Build context** to copy a selection into ChatGPT or Claude.

## First run on Windows

1. Extract this ZIP into a fresh folder. Open the folder containing `package.json` in VS Code.
2. Use Node.js 24 LTS (24.12 or newer) with npm. In the integrated PowerShell terminal, run:

```powershell
npm ci
npm run dev
```

3. Open the local URL printed by Vite. Pick a template or write a **New note**, then try **Build context** and **Copy**. Without Firebase settings you use the site as a guest: notes stay in that browser tab until it is closed.
4. To work with Codex, leave the dev server running, open a second terminal in the same folder, and start `codex` if installed. Project guidance is in `AGENTS.md`.

## Connect your own Firebase project when ready

1. Create or choose a Firebase project and register a **Web app** in Project settings. Copy its web configuration.
2. In Authentication → Sign-in method, enable **Google** and select a support email. In Authentication → Settings → Authorized domains, add **localhost** if needed. Use **localhost** in your browser for this flow.
3. Create the default Cloud Firestore database in production mode and choose its region. In Firestore → Rules, publish the included `firestore.rules` before using account storage. Publishing rules applies to the selected database; these rules are intended for a dedicated Locked Notes project.
4. At the project root:

```powershell
Copy-Item .env.example .env.local
```

Fill in the four `VITE_FIREBASE_*` settings in `.env.local` from the Web app config. Keep the emulator switch false for a real Firebase project. These are browser app identifiers. Service account keys and admin credentials belong outside the frontend.
5. Restart the dev server, open its localhost URL, and click **Sign in with Google**. Create a note, refresh and confirm it is still available. Everything written as a guest in that tab moves into the account automatically after signing in.

## Local emulator option

For simulated Google sign-in and private account testing on your laptop, use Java 21+ and the Firebase CLI (tested with 15.38.1). The website itself runs with npm alone. Keep the CLI as separate tooling.

- Put `VITE_USE_FIREBASE_EMULATORS=true` in `.env.local`. This uses the fixed demo project ID and local ports. The development app ignores any cloud project identifiers in this mode.
- In terminal 1, run `firebase emulators:start --only "auth,firestore" --project demo-locked-notes`.
- In terminal 2, run `npm run dev`. Open the local URL and use the simulated provider.
- To run the integration check, stop the manual emulators first. Run `firebase emulators:exec --only "auth,firestore" --project demo-locked-notes "node tests/firebase.emulator.mjs"`. This test creates synthetic users and checks access rules, including Delete my data.

## Checks and build

```powershell
npm test
npm run build
npm run preview
```

The build type-checks the source and writes the Firebase Hosting files to `dist/`. A live release requires the real Web app settings at build time. When you choose to publish, select your project explicitly with the Firebase CLI and deploy the included Hosting config, Firestore rules and indexes. Local development and builds do not publish anything.

## CI/CD (GitHub Actions)

`.github/workflows/ci.yml` runs on every push to `main` and every pull request:

- **Website tests and build:** `npm test`, then `npm run build` (type check plus production build).
- **MCP server tests:** type check, then the OAuth and tool tests against the Auth and Firestore emulators.
- **Firestore rules tests:** `tests/firebase.emulator.mjs` against the emulators.

The checks use only the `demo-locked-notes` emulator project, so they need no secrets and never touch the live project.

**Deploy:** after all three checks pass on a push to `main`, the **Deploy website** job builds a fresh `dist/` and runs `firebase deploy --only hosting`. Firestore rules are not deployed automatically: deploy them by hand with `firebase deploy --only firestore:rules` when they change.

**MCP server:** after the same three checks, the **Deploy MCP server** job builds `server/Dockerfile` and deploys it to Cloud Run (`asia-south1`), only when `server/` or `src/lib/vault.ts` changed. Its cost limits and one-time Google Cloud setup are in [server/README.md](server/README.md#deploy-cloud-run). It also needs `VITE_MCP_SERVER_URL` in the `production` environment; the website uses the same value to reach the server from `/connect`.

One-time setup in the GitHub repository, under **Settings > Environments > New environment**, named `production`:

- **Environment variables:** `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID` and `VITE_RECAPTCHA_SITE_KEY`, with the same values as your local `.env`. These are public in the browser anyway. Optionally add `VITE_MCP_SERVER_URL` once the server is deployed. Never add `VITE_APPCHECK_DEBUG_TOKEN`.
- **Keyless sign-in variables:** `GCP_WORKLOAD_IDENTITY_PROVIDER` (`projects/<project number>/locations/global/workloadIdentityPools/github/providers/github-actions`) and `GCP_SERVICE_ACCOUNT` (the deploy service account's email). These are not secrets.
- **Deployment branches:** allow `main` only.

The deploy uses Workload Identity Federation, so no service account key exists. In Google Cloud:

- The `github-deploy` service account has only the Firebase Hosting Admin and Firebase Viewer roles.
- The `github` pool's OIDC provider trusts `https://token.actions.githubusercontent.com` with the condition `assertion.repository == 'dhaniket/Locked-Notes' && assertion.ref == 'refs/heads/main'`.
- The pool's identities for that repository may impersonate the service account (Workload Identity User).

Until that setup is done, the checks still pass and the deploy job fails at "Check the web settings are filled".

## Architecture and tradeoffs

| Component | Implementation |
| --- | --- |
| Frontend | React + TypeScript built with Vite. Main screens and styles live in `src/workspace.tsx`, `src/dialogs.tsx` and `src/globals.css`. |
| Identity | Firebase Authentication with the Google provider. Account changes remount the workspace under the new UID. |
| Private notes | Firestore stores one versioned document at `vaults/{uid}` containing notes, collections and optional bundles. Security rules allow individual document reads, writes and deletion only by its owner. Collection-wide reads are disabled. |
| Consistency | Transactions initialize a new vault and compare revisions on saves. A stale edit reloads the latest data and lets the user review before retrying. |
| Scope | A personal vault is limited to 500 notes, 100 collections, 50 saved contexts and a conservative 768 KiB serialized write budget. Edited previews saved with contexts count toward that budget. A larger or collaborative product would benefit from separate note documents. |
| Portability | `src/lib/vault.ts` contains note validation, edits, merging vaults (guest carry-over and file import), templates, context formatting, preview-edit merging and private-detail hiding independently of Firebase. |

The app has no Cloudflare or Drizzle runtime and requires no local SQL migration. This is a fresh Firebase data store; an existing hosted account's records are separate. The AI workflow uses copy and paste.

## Dependency choices

Direct dependencies are pinned, and `package-lock.json` records the pinned versions. The npm script policy skips Firebase's install-time config discovery because the app passes its config explicitly. It also skips protobufjs's optional version-scheme notifier. The Firebase CLI used for optional emulator and cloud operations is separate from the app's dependency tree.

The existing lockfile pins the Firestore SDK’s transitive Node gRPC dependency to 1.14.7. The SDK resolved 1.9.16 on its own, which npm audit flagged. Recheck this scoped override when upgrading Firebase.


## Improvements in this revision

- **Chat handoff:** copy a summary prompt into a long chat and paste the reply back. It is saved as a Handoff note when the dialog closes (**Don't save** discards it). Handoffs have their own **Handoffs** section in the sidebar and don't appear in Overview or collections (no collection is shown for them; cards show when each was saved). A handoff saved without a title is named from the summary's **Goal** line, or else the date and time. Only the **10 latest** are kept: saving another removes the oldest, but a note whose type is changed away from Handoff is never removed, and imports never remove any. Deleting a collection keeps the handoffs stored with it. Select **Build context** on a handoff to continue in a new chat.
- **Build context from any note:** every note card has **Build context** and **Copy**. The builder lists notes in the order they are ticked, has an inline **+ Add a note** form that ticks the new note, and its pencil opens the full note editor on top.
- **Saved contexts:** give a selection a name and it autosaves (listed under Saved contexts in the sidebar; stored as `bundles`). A saved context remembers its notes, their order, its destination and any preview edits. It references notes, so editing a note updates every saved context that uses it. Closing an unnamed selection with changes offers **Save this as a context?**.
- **Editable preview:** the builder's preview can be edited before copying. When notes are ticked or unticked, edits are carried over by a line-based merge; only an edit to a note that was removed asks to update the preview.
- **Destinations:** format context as a new chat message (each note as its title and text), Claude Project instructions, ChatGPT custom instructions (with a 1,500-character check), or a downloadable CLAUDE.md or AGENTS.md file.
- **Private details:** wrap text in `[[ ]]` (or use Mark as private) to copy it as `[PRIVATE]`, or `[[LABEL: text]]` to copy it as `[LABEL]`. The builder hides them by default; with Hide ticked they stay hidden in preview edits too, including a value changed while they were shown.
- **Onboarding:** guests and new accounts start with an empty vault in one **General** collection, with fill-in-the-blank templates (templates belong to Personal, Work or Learning and are offered where those collections exist; General offers all). A guest's notes stay in the browser tab and can be imported after signing in.
- **Safer editing:** the note editor, Chat handoff and builder ask before discarding unsaved changes, inside the site rather than with a browser prompt. Esc closes only the top dialog. A note editor refuses to save over a newer version of the note.
- **Deployment note:** saved contexts are an optional `bundles` list in `vaults/{uid}`; each may also carry an optional `target` and `edit`. Publish the updated `firestore.rules` together with the new Hosting build; with the old rules, saving bundles and creating new accounts fails. Delete my data also needs the current rules, which let owners delete their own vault; run `firebase deploy --only firestore:rules`.

- Shared vault validation checks note and collection shape, unique identifiers, and references to existing collections. Malformed guest data is not silently overwritten; the guest can retry or explicitly start over.
- Stale editor retries are blocked after a version conflict. Copy unsaved text and reopen the note to review the latest revision before writing.
- **Guest carry-over and Import from file** use one merge (`mergeVault`): notes, collections and saved contexts (with destination and edits) are added; nothing in the vault is replaced. A note already present (same collection name, title, text and type) is skipped; a changed note is added as a separate note; a saved context with a taken name becomes "Name (2)". A merge that would pass a limit adds nothing. Import from file is in Account and reads files made by Export vault.
- Note icon picker, character count, context selection controls and context length display.
- Signed-in users can export the vault as readable JSON via Account. Import from file adds anything in such a file that is missing from the vault, so it also works as a restore. Keep the export private.
- **Sign-in** uses a Google pop-up and falls back to a same-tab redirect where pop-ups are blocked (some phone and in-app browsers). Account shows the Google name, email and profile picture (allowed in the CSP from `lh3.googleusercontent.com`); the sidebar account box opens it. Signing out shows a short notice that the notes are safe.
- **AI apps (MCP):** the MCP server in `server/` lets Claude and ChatGPT use the vault (see `server/README.md`). An app connecting sends the person to **`/connect`**, where they sign in and choose permissions; Account → **Connected apps** lists connections (`users/{uid}/connections/{clientId}`, readable and deletable only by the owner) with **Disconnect**. Delete my data disconnects every app.
- **AI activity and undo:** every change an AI app makes is recorded by the server in the same transaction (`users/{uid}/activity/{id}`, kept 30 days): which app, which tool, a one-line summary, and what each touched note, collection or saved context looked like before and after (`diffVault` in `src/lib/vault.ts`). Account → **AI activity** lists them with **Undo**, which restores the vault and marks the entry undone in one transaction (`undoChange`), and refuses if any touched item changed again afterwards. The owner can read and delete their activity and may only mark an entry undone; Delete my data deletes it. Set `VITE_MCP_SERVER_URL` to the server's address; `npm run dev:emulators` runs the site against the emulators.
- **Say "Locked Notes" when you ask an AI app to remember something.** Claude and ChatGPT have their own built-in memory, and a plain "Remember that I like green tea" usually goes there, not into your vault. Name the vault to use Locked Notes: "Remember in Locked Notes that I like green tea", "Save to my Locked Notes vault: …", "Save a handoff of this chat to Locked Notes". If you don't use the app's own memory, you can turn it off in that app's settings.
- **Collections** can be renamed, recolored or deleted with the pencil next to a collection title. Deleting moves its notes to another collection (the default) or deletes them, removing them from saved contexts; the last collection can't be deleted.
- **Delete my data** (Account): type DELETE and confirm with Google; the vault document is deleted, then the Firebase sign-in, and the page returns to the guest workspace. It can't be undone.
- Hosting adds basic anti-framing, MIME-sniffing and referrer headers without changing Google popup authentication configuration.

## Verification and limitations

The Firebase storage path, document format, existing note limits and UI theme are retained; no database migration or new runtime dependency is introduced. Unit tests cover the new pure functions and validation, and the emulator script adds negative rule tests. `npm test`, `npm run build` and the emulator test pass for this revision. Run `npm ci`, `npm test`, `npm run build` and the emulator command above before replacing the original project or deploying.

The existing single-document model deliberately keeps the application simple and compatible with existing accounts. The rules enforce ownership, revision increments and top-level shape/size bounds, but do not enforce the schema of every element of the arrays; Zod is client-side validation, not a security boundary. A future per-note document model would permit per-note rules and more granular writes, but requires a migration and compatibility testing. Vault contents are access-controlled, not end-to-end encrypted. Account deletion and data restoration are not implemented. The Firebase Spark plan can be used within its quotas; verify current service limits and configure the correct project before any deployment.
