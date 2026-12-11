# Upgrade review and acceptance gate

Baseline: Locked-Notes-Firebase(2).zip. Original archive was not changed. This is an upgrade candidate, not a production-certified release.

## Review decisions

| Finding | Decision |
|---|---|
| Stale editor could retry using newly loaded version and overwrite another tab's edit | Prevent a stale editor from saving again until reopened; preserve draft in open dialog for manual copying. |
| Guest import ignores some metadata changes | Detect star/icon changes; deduplicate exact variants and preserve existing account notes. |
| Guest state only checked array shapes | Reuse vault schema and validate identifier uniqueness and collection references. Corrupt data is not silently overwritten. |
| Context builder requires individual selection | Add bulk selection of visible notes, clear selection and character count. |
| No portable export | Add account JSON export; no restore or automatic transfer. |
| Basic hosting security headers missing | Add nosniff, anti-framing and referrer policy. No popup-breaking COOP policy. |
| Firestore rules only validate document envelope | Make required keys explicit; keep owner-only read/write and version enforcement. Full per-note rule validation remains a limitation of array storage. |
| Single-document vault size and contention | Keep existing schema and 768 KiB application write budget. Do not migrate existing records in this revision. |
| Account deletion | Deferred: requires a deliberately designed reauthentication and data/auth deletion workflow. No deletion permission added. |
| Dependency versions and security | Preserve all direct versions, transitive resolutions and script policy; align minimum Node version with existing SDK requirements. Registry unavailable; audit not completed. |

## Verification performed during preparation

- Compared uploaded archive with changed source; existing asset files and Firebase initialization unchanged.
- All seven TS/TSX source files transpiled for syntax using locally installed TypeScript, zero syntax diagnostics. This is not a full typecheck.
- Both JavaScript test files pass Node syntax checks.
- Package and lockfile dependency entries compared against baseline, unchanged except root Node engine minimum.
- npm installation blocked: no registry DNS access; offline cache lacks Zod. npm test and build attempts could not start successfully because dependencies are unavailable. Local runtime is Node 22, while the existing project requires Node 24.12+.
- Browser rendering, Firebase emulator tests, live Firebase and npm audit are NOT verified.

## Acceptance gate on your laptop

Use a new folder and keep the original project and its .env.local. Run `node -v` (24.12+), `npm ci`, `npm test` (nine unit cases expected), `npm run build`, and `npm audit`. Run the existing emulator command in README with the dedicated demo project before touching production rules. Then compare baseline and candidate in the browser:

1. Guest: create, edit, star, remove, reload, search, sort, filter, grid/list, collection creation, copy and builder. Check the new icon picker and counts.
2. Builder: select visible notes in one collection, switch collection, select more, verify previous selections persist, clear all and copy.
3. Auth emulator: sign in, save, refresh, sign out; verify a second user cannot read or change the first user's notes. Import a guest note with only its star or icon changed; repeat import and verify no duplicate identical variant.
4. Open the same note in two signed-in tabs. Change it in the first; attempt save in the second. Verify conflict warning, retained draft and blocked retry until the editor is closed and reopened. Verify original successful edit is preserved.
5. Export via Account, open the JSON locally and verify all notes/collections are present. Do not commit exports.
6. Confirm mobile layout, dialogs and Google popup flow before release. Deploy only after all checks pass.
