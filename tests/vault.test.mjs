import test from "node:test";
import assert from "node:assert/strict";
import { starterVault, applyAction, actionSchema, editedDemoNotes, contextText, vaultSchema, exportVault, mergeSelection, continueSelection, handoffPrompt, formatContext, redactPrivate, revealPrivate, countPrivate } from "../src/lib/vault.ts";

test("note edits, stars and deletes affect only the chosen note", () => {
  const start = starterVault();
  const fields = { ...start.notes[0], title: "DSA", text: "Use C++." };
  let vault = applyAction(start, actionSchema.parse({ kind: "create", fields }));
  const id = vault.notes[0].id;
  vault = applyAction(vault, actionSchema.parse({ kind: "edit", id, fields: { ...fields, text: "Give one hint." } }));
  vault = applyAction(vault, { kind: "star", id, starred: true });
  assert.equal(vault.notes[0].starred, true);
  assert.match(contextText([vault.notes[0]], vault.collections), /Give one hint/);
  assert.deepEqual(applyAction(vault, { kind: "remove", id }), start);
});

test("repeated demo imports do not duplicate edited notes", () => {
  const base = starterVault();
  let demo = applyAction(base, { kind: "collection", name: "DSA", color: "blue" });
  demo = applyAction(demo, actionSchema.parse({ kind: "create", fields: { ...base.notes[0], collectionId: demo.collections.at(-1).id } }));
  const action = actionSchema.parse({ kind: "import", notes: editedDemoNotes(demo) });
  const once = applyAction(base, action);
  assert.deepEqual(applyAction(once, action), once);
  assert.equal(once.collections.length, 4);
  assert.equal(once.notes.length, base.notes.length + 1);
});


test("metadata-only demo edits are imported without overwriting existing notes", () => {
  const base = starterVault();
  const first = base.notes[0];
  let demo = applyAction(base, { kind: "star", id: first.id, starred: false });
  demo = applyAction(demo, actionSchema.parse({ kind: "edit", id: first.id, fields: { ...first, icon: "spark" } }));
  const notes = editedDemoNotes(demo);
  assert.equal(notes.length, 1);
  const action = actionSchema.parse({ kind: "import", notes });
  const imported = applyAction(base, action);
  assert.equal(imported.notes.length, base.notes.length + 1);
  assert.equal(imported.notes[0].icon, "spark");
  assert.equal(imported.notes[0].starred, false);
  assert.deepEqual(imported.notes.find(n => n.id === first.id), first);
  assert.deepEqual(applyAction(imported, action), imported);
});

test("star-only and icon-only changes are individually recognized", () => {
  const base = starterVault();
  const first = base.notes[0];
  assert.equal(editedDemoNotes(applyAction(base, { kind: "star", id: first.id, starred: !first.starred })).length, 1);
  assert.equal(editedDemoNotes(applyAction(base, { kind: "edit", id: first.id, fields: { ...first, icon: "spark" } })).length, 1);
  assert.deepEqual(editedDemoNotes(base), []);
});

test("shared vault validation accepts existing data and rejects corrupt records", () => {
  const base = starterVault();
  assert.deepEqual(vaultSchema.parse(base), base);
  assert.equal(vaultSchema.safeParse({ ...base, notes: [...base.notes, base.notes[0]] }).success, false);
  assert.equal(vaultSchema.safeParse({ ...base, collections: [...base.collections, base.collections[0]] }).success, false);
  assert.equal(vaultSchema.safeParse({ ...base, notes: [{ ...base.notes[0], collectionId: "missing" }] }).success, false);
  assert.equal(vaultSchema.safeParse({ ...base, notes: [{ ...base.notes[0], icon: "invalid" }] }).success, false);
  assert.equal(vaultSchema.safeParse({ ...base, notes: [{ ...base.notes[0], text: "" }] }).success, false);
});

test("JSON export preserves every note and collection and omits account credentials", () => {
  const base = starterVault();
  const payload = JSON.parse(exportVault(base, new Date("2026-01-01T00:00:00Z")));
  assert.equal(payload.format, "locked-notes-export");
  assert.equal(payload.version, 1);
  assert.equal(payload.exportedAt, "2026-01-01T00:00:00.000Z");
  assert.deepEqual(payload.data, base);
  assert.deepEqual(Object.keys(payload).sort(), ["data", "exportedAt", "format", "version"]);
});

test("bulk selection preserves selections across collection filters", () => {
  assert.deepEqual(mergeSelection(["a", "b"], ["b", "c"], true), ["a", "b", "c"]);
  assert.deepEqual(mergeSelection(["a", "b"], ["b", "c"], false), ["a"]);
  assert.deepEqual(mergeSelection(["a"], [], true), ["a"]);
});

test("invalid actions and collection references cannot change the vault", () => {
  const base = starterVault();
  const fields = { ...base.notes[0], title: "  " };
  assert.equal(actionSchema.safeParse({ kind: "create", fields }).success, false);
  assert.throws(() => applyAction(base, { kind: "create", fields: { ...base.notes[0], collectionId: "missing" } }), /Choose a collection/);
  assert.throws(() => applyAction(base, { kind: "collection", name: "PERSONAL", color: "blue" }), /already exists/);
  assert.throws(() => applyAction(base, { kind: "remove", id: "missing" }), /no longer/);
});

test("context formatting handles no selection and preserves note text", () => {
  const base = starterVault();
  assert.equal(contextText([], base.collections), "");
  const text = contextText([base.notes[0]], base.collections);
  assert.match(text, /## My writing style/);
  assert.match(text, /Preference · Personal/);
  assert.ok(text.endsWith(base.notes[0].text));
});

test("session notes are placed last under a continuation heading", () => {
  const base = starterVault();
  const session = base.notes.find(n => n.type === "Session");
  const style = base.notes[0];
  const text = contextText([session, style], base.collections);
  assert.match(text, /continuing earlier work/);
  assert.ok(text.indexOf("## " + style.title) < text.indexOf("# Where we left off"));
  assert.ok(text.endsWith(session.text));
  assert.doesNotMatch(contextText([style], base.collections), /Where we left off/);
});

test("continuing a session selects it plus starred non-session notes", () => {
  let vault = starterVault();
  const session = vault.notes.find(n => n.type === "Session");
  vault = applyAction(vault, { kind: "star", id: session.id, starred: true });
  const ids = continueSelection(vault.notes, session.id);
  assert.equal(ids[0], session.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids.slice(1).sort(), vault.notes.filter(n => n.starred && n.type !== "Session").map(n => n.id).sort());
  assert.match(handoffPrompt, /Next steps/);
});

test("session notes validate as part of a vault", () => {
  const base = starterVault();
  assert.ok(base.notes.some(n => n.type === "Session" && n.icon === "history"));
  assert.equal(vaultSchema.safeParse(base).success, true);
});

test("bundles save, update, reject duplicates and follow note deletions", () => {
  const base = starterVault();
  const [a, b] = base.notes;
  let vault = applyAction(base, actionSchema.parse({ kind: "bundle", name: "Writing", noteIds: [a.id, b.id, a.id, "missing"] }));
  const bundle = vault.bundles.at(-1);
  assert.deepEqual(bundle.noteIds, [a.id, b.id]);
  assert.throws(() => applyAction(vault, { kind: "bundle", name: "writing", noteIds: [a.id] }), /already exists/);
  assert.throws(() => applyAction(vault, { kind: "bundle", name: "Empty", noteIds: ["missing"] }), /at least one note/);
  vault = applyAction(vault, { kind: "bundle", id: bundle.id, name: "Writing", noteIds: [b.id] });
  assert.deepEqual(vault.bundles.at(-1).noteIds, [b.id]);
  vault = applyAction(vault, { kind: "remove", id: b.id });
  assert.equal(vault.bundles.some(x => x.id === bundle.id), false);
  assert.ok(vault.bundles.every(x => !x.noteIds.includes(b.id)));
  assert.equal(vaultSchema.safeParse(vault).success, true);
  vault = applyAction(vault, { kind: "remove-bundle", id: vault.bundles[0].id });
  assert.equal(vault.bundles.length, 0);
});

test("vaults saved before bundles existed still validate", () => {
  const { bundles, ...older } = starterVault();
  assert.equal(vaultSchema.safeParse(older).success, true);
  const vault = applyAction(older, { kind: "bundle", name: "First", noteIds: [older.notes[0].id] });
  assert.equal(vault.bundles.length, 1);
});

test("private details are hidden, labelled or revealed", () => {
  const text = "Work at [[EMPLOYER: Northwind]] with [[Sam Lee]] on [[client name: Acme]].";
  assert.equal(redactPrivate(text), "Work at [EMPLOYER] with [PRIVATE] on [CLIENT_NAME].");
  assert.equal(revealPrivate(text), "Work at Northwind with Sam Lee on Acme.");
  assert.equal(countPrivate(text), 3);
  assert.equal(countPrivate("Plain [text] and [[ ]]"), 0);
});

test("each destination formats the same notes appropriately", () => {
  const base = starterVault();
  const about = base.notes.find(n => n.title === "About me");
  const notes = [base.notes[0], about];
  const chat = formatContext(notes, base.collections, "chat");
  assert.match(chat, /^Use the following saved context/);
  assert.match(chat, /\[EMPLOYER\]/);
  assert.doesNotMatch(chat, /Northwind/);
  assert.match(chat, /private placeholders/);
  assert.match(formatContext(notes, base.collections, "chat", false), /Northwind Studio/);
  const project = formatContext(notes, base.collections, "project");
  assert.ok(project.indexOf("# About me and my work") < project.indexOf("# Preferences"));
  const chatgpt = formatContext(notes, base.collections, "chatgpt");
  assert.match(chatgpt, /^About me and my work:\n- About me: /);
  assert.doesNotMatch(chatgpt, /#/);
  const file = formatContext(notes, base.collections, "claude-md");
  assert.match(file, /^# CLAUDE\.md\n/);
  assert.match(file, /### My writing style/);
  assert.match(formatContext(notes, base.collections, "agents-md"), /^# AGENTS\.md/);
  assert.equal(formatContext([], base.collections, "project"), "");
});
