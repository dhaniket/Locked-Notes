import test from "node:test";
import assert from "node:assert/strict";
import { starterVault, applyAction, actionSchema, editedDemoNotes, contextText, vaultSchema, exportVault, mergeSelection, handoffPrompt, formatContext, redactPrivate, revealPrivate, countPrivate, privateSpanAt, privateValues, hideValues, formatMarked, unmark, hideRevealedEdit, rebaseEdit, emptyVault, templates, templatesFor, noteFields } from "../src/lib/vault.ts";

test("note edits, stars and deletes affect only the chosen note", () => {
  const start = starterVault();
  const fields = { ...start.notes[0], title: "DSA", text: "Use C++." };
  let vault = applyAction(start, actionSchema.parse({ kind: "create", fields }));
  const id = vault.notes[0].id;
  vault = applyAction(vault, actionSchema.parse({ kind: "edit", id, fields: { ...fields, text: "Give one hint." } }));
  vault = applyAction(vault, { kind: "star", id, starred: true });
  assert.equal(vault.notes[0].starred, true);
  assert.match(contextText([vault.notes[0]]), /Give one hint/);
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
  assert.equal(contextText([]), "");
  const text = contextText([base.notes[0]]);
  assert.match(text, /## My writing style/);
  assert.equal(text.split("\n").slice(2).join("\n"), "## My writing style\n" + base.notes[0].text);
  assert.doesNotMatch(text, /Personal|Preference/);
  assert.ok(text.endsWith(base.notes[0].text));
});

test("session notes are placed last under a continuation heading", () => {
  const base = starterVault();
  const session = base.notes.find(n => n.type === "Session");
  const style = base.notes[0];
  const text = contextText([session, style]);
  assert.match(text, /continuing earlier work/);
  assert.ok(text.indexOf("## " + style.title) < text.indexOf("# Where we left off"));
  assert.ok(text.endsWith(session.text));
  assert.doesNotMatch(contextText([style]), /Where we left off/);
});

test("the handoff prompt asks for the summary headings", () => {
  for (const heading of ["Goal", "Decisions made", "Current state", "Open questions", "Next steps"]) assert.match(handoffPrompt, new RegExp(heading));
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

test("saved contexts remember their destination", () => {
  const base = starterVault();
  const [a, b] = base.notes;
  let vault = applyAction(base, actionSchema.parse({ kind: "bundle", name: "Repo", noteIds: [a.id], target: "claude-md" }));
  const saved = vault.bundles.at(-1);
  assert.equal(saved.target, "claude-md");
  vault = applyAction(vault, actionSchema.parse({ kind: "bundle", id: saved.id, name: "Repo", noteIds: [a.id, b.id], target: "agents-md" }));
  assert.equal(vault.bundles.at(-1).target, "agents-md");
  assert.equal(vaultSchema.safeParse(vault).success, true);
  assert.equal(actionSchema.safeParse({ kind: "bundle", name: "Bad", noteIds: [a.id], target: "email" }).success, false);
  // No destination given: no target key is stored (Firestore rejects undefined fields).
  vault = applyAction(vault, { kind: "bundle", name: "Plain", noteIds: [a.id] });
  assert.equal("target" in vault.bundles.at(-1), false);
});

test("hidden values in an edited preview are replaced by their placeholders", () => {
  const values = privateValues("Client [[CLIENT: Acme Corp]] and [[Bob]].");
  assert.deepEqual(values, [{ value: "Acme Corp", placeholder: "[CLIENT]" }, { value: "Bob", placeholder: "[PRIVATE]" }]);
  assert.equal(hideValues("Ask Acme Corp and bob. Bobby stays.", values), "Ask [CLIENT] and [PRIVATE]. Bobby stays.");
  assert.equal(hideValues("Nothing private here.", values), "Nothing private here.");
});

test("values changed while private details were shown are still hidden", () => {
  const base = starterVault();
  const note = { ...base.notes[0], title: "Client", text: "Client: [[CLIENT: Acme Corp]] in [[Berlin]].\nSecond line." };
  const values = privateValues(note.text);
  for (const target of ["chat", "project", "claude-md", "chatgpt"]) {
    const marked = formatMarked([note], base.collections, target);
    const revealed = unmark(marked);
    assert.equal(revealed, formatContext([note], base.collections, target, false), target);
    // The person replaces the private value and adds a line, then ticks Hide again.
    const hidden = hideRevealedEdit(marked, revealed.replace("Acme Corp", "Globex Inc") + "\n\nToday I need help.", values);
    assert.doesNotMatch(hidden, /Globex|Acme|Berlin/, target);
    assert.match(hidden, /\[CLIENT\] in \[PRIVATE\]/, target);
    assert.match(hidden, /Today I need help\.$/, target);
  }
  const marked = formatMarked([note], base.collections, "chat");
  const revealed = unmark(marked);
  // Typing inside a value hides the whole new value.
  assert.match(hideRevealedEdit(marked, revealed.replace("Acme Corp", "Acme Corporation Ltd"), values), /Client: \[CLIENT\] in/);
  // Deleting a value outright removes it instead of bringing its placeholder back.
  assert.match(hideRevealedEdit(marked, revealed.replace("Acme Corp ", ""), values), /Client: in \[PRIVATE\]\./);
  // Unchanged text is untouched.
  assert.match(hideRevealedEdit(marked, revealed, values), /Second line\./);
});

test("saved contexts keep, replace and remove preview edits", () => {
  const base = starterVault();
  const [a] = base.notes;
  const edit = { text: "Hello\n\n## " + a.title, base: "## " + a.title };
  let vault = applyAction(base, actionSchema.parse({ kind: "bundle", name: "Edited", noteIds: [a.id], edit }));
  const saved = vault.bundles.at(-1);
  assert.deepEqual(saved.edit, edit);
  assert.equal(vaultSchema.safeParse(vault).success, true);
  // Leaving edit out keeps it; null removes the key entirely (Firestore rejects undefined).
  vault = applyAction(vault, actionSchema.parse({ kind: "bundle", id: saved.id, name: "Edited", noteIds: [a.id] }));
  assert.deepEqual(vault.bundles.at(-1).edit, edit);
  vault = applyAction(vault, actionSchema.parse({ kind: "bundle", id: saved.id, name: "Edited", noteIds: [a.id], edit: null }));
  assert.equal("edit" in vault.bundles.at(-1), false);
  assert.equal(actionSchema.safeParse({ kind: "bundle", name: "Huge", noteIds: [a.id], edit: { text: "x".repeat(20001), base: "" } }).success, false);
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

test("the private detail under the cursor or selection can be found and unwrapped", () => {
  const text = "Hi [[CLIENT: Acme]] and [[Sam]].";
  const first = privateSpanAt(text, 8);
  assert.deepEqual(first, { start: 3, end: 19, value: "Acme" });
  assert.equal(text.slice(0, first.start) + first.value + text.slice(first.end), "Hi Acme and [[Sam]].");
  assert.equal(privateSpanAt(text, 26, 28).value, "Sam");
  assert.equal(privateSpanAt(text, 1), undefined);
  assert.equal(privateSpanAt(text, 19), undefined);
});

test("every vault starts with collections but no notes or bundles", () => {
  const vault = emptyVault();
  assert.equal(vault.notes.length, 0);
  assert.deepEqual(vault.bundles, []);
  assert.deepEqual(vault.collections.map(c => c.name), ["General"]);
  assert.equal(vaultSchema.safeParse(vault).success, true);
});

test("everything a guest writes in an empty vault is offered for import after sign-in", () => {
  let guest = emptyVault();
  guest = applyAction(guest, { kind: "create", fields: { title: "About me", text: "I am a backend developer.", collectionId: "general", type: "Context", icon: "user", color: "pink" } });
  const notes = editedDemoNotes(guest);
  assert.equal(notes.length, 1);
  const account = applyAction(emptyVault(), actionSchema.parse({ kind: "import", notes }));
  assert.equal(account.notes[0].title, "About me");
  assert.deepEqual(editedDemoNotes(emptyVault()), []);
});

test("templates are valid notes once their blanks are filled in", () => {
  const collections = new Set(starterVault().collections.map(c => c.id));
  for (const t of templates) {
    assert.ok(t.fields.text.includes("___"));
    assert.ok(collections.has(t.collectionId));
    assert.equal(noteFields.safeParse({ ...t.fields, collectionId: t.collectionId, text: t.fields.text.replaceAll("___", "x") }).success, true);
  }
});

test("templates follow the collection and only those for collections in the vault are offered", () => {
  const all = starterVault().collections;
  for (const c of all) {
    const own = templatesFor(c.id, all);
    assert.equal(own.length, 3);
    assert.ok(own.every(t => t.collectionId === c.id));
  }
  assert.equal(templatesFor(undefined, all).length, templates.length);
  assert.equal(templatesFor("my-own-collection", all).length, templates.length);
  // A new vault has only General: every place offers every template.
  const fresh = emptyVault().collections;
  for (const where of ["general", undefined, "my-own-collection"]) assert.equal(templatesFor(where, fresh).length, templates.length);
  // A vault with only Work offers just the Work templates.
  const workOnly = all.filter(c => c.id === "work");
  assert.ok(templatesFor(undefined, workOnly).every(t => t.collectionId === "work"));
});

test("preview edits carry over when the notes change", () => {
  const base = "A note\n\nB note";
  // A line added at the end stays at the end after another note is added.
  assert.equal(rebaseEdit(base, base + "\n\nToday: fix the bug", base + "\n\nC note"), base + "\n\nC note\n\nToday: fix the bug");
  // A line added at the start stays at the start.
  assert.equal(rebaseEdit(base, "Hi!\n" + base, "Z note\n\n" + base), "Hi!\nZ note\n\n" + base);
  // An edit inside a note that is still selected is placed by the text around it.
  assert.equal(rebaseEdit(base, "A note, edited\n\nB note", "A note\n\nB note\n\nC note"), "A note, edited\n\nB note\n\nC note");
  // An edit inside a note that was removed can't be placed.
  assert.equal(rebaseEdit(base, "A note\n\nB note, edited", "A note"), null);
  // Edits in two places still let a note be added between them.
  assert.equal(rebaseEdit("Intro\n\nA\n\nB", "Intro, hi\n\nA\n\nB\n\nThanks", "Intro\n\nA\n\nC\n\nB"), "Intro, hi\n\nA\n\nC\n\nB\n\nThanks");
  // Text typed onto the last line follows that note when another note is added after it.
  assert.equal(rebaseEdit(base, base + " today", base + "\n\nC note"), "A note\n\nB note today\n\nC note");
  // Lines typed directly under a note (no blank line) stay with that note; the new note goes after them.
  assert.equal(rebaseEdit("Intro\n\n## A\nA text", "Hi\n\n## A\nA text\nmore A", "Intro\n\n## A\nA text\n\n## B\nB text"), "Hi\n\n## A\nA text\nmore A\n\n## B\nB text");
  // No edit: just the new text.
  assert.equal(rebaseEdit(base, base, "A note"), "A note");
});

test("preview edits survive adding a note in every destination format", () => {
  const v = starterVault();
  const [n1, n2, n3] = v.notes;
  for (const target of ["chat", "project", "claude-md", "agents-md", "chatgpt"]) {
    const base = formatContext([n2, n3], v.collections, target);
    const lines = base.split("\n");
    lines[0] += " (edited)";
    const mine = lines.join("\n") + "\n\nToday I need help with onboarding.";
    const out = rebaseEdit(base, mine, formatContext([n1, n2, n3], v.collections, target));
    assert.ok(out, target);
    assert.ok(out.includes("(edited)") && out.includes(n1.title) && out.endsWith("Today I need help with onboarding."), target);
  }
});

test("copied context leaves out note types and collections", () => {
  const base = starterVault();
  const note = base.notes.find(n => n.type === "Context");
  assert.doesNotMatch(contextText([note]), /Background|Personal/);
});
