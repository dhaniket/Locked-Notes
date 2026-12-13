import test from "node:test";
import assert from "node:assert/strict";
import { starterVault, applyAction, actionSchema, mergeVault, parseExport, describeAdded, contextText, vaultSchema, exportVault, mergeSelection, handoffPrompt, formatContext, redactPrivate, revealPrivate, countPrivate, privateSpanAt, privateValues, hideValues, formatMarked, unmark, hideRevealedEdit, rebaseEdit, emptyVault, handoffLimit, handoffTitle, savedContextText, templates, templatesFor, noteFields, diffVault, describeChange, undoChange, changePlanSchema, isEmptyChange } from "../src/lib/vault.ts";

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

const note = (title, text, collectionId = "general") => ({ title, text, collectionId, type: "Context", icon: "user", color: "pink" });

test("a guest tab carries over notes, collections and saved contexts once", () => {
  let guest = applyAction(emptyVault(), { kind: "collection", name: "DSA", color: "blue" });
  const dsa = guest.collections.at(-1).id;
  guest = applyAction(guest, { kind: "create", fields: note("About me", "I am a backend developer.") });
  guest = applyAction(guest, { kind: "create", fields: note("Arrays", "Use C++.", dsa) });
  guest = applyAction(guest, { kind: "star", id: guest.notes[0].id, starred: true });
  guest = applyAction(guest, { kind: "bundle", name: "Interview prep", noteIds: guest.notes.map(n => n.id).reverse(), target: "claude-md", edit: { text: "edited", base: "generated" } });
  const first = mergeVault(emptyVault(), guest);
  assert.deepEqual(first.added, { notes: 2, collections: 1, bundles: 1 });
  assert.equal(describeAdded(first.added), "2 notes, 1 collection and 1 saved context");
  const account = first.vault;
  assert.equal(vaultSchema.safeParse(account).success, true);
  const bundle = account.bundles[0];
  assert.deepEqual(bundle.noteIds.map(id => account.notes.find(n => n.id === id).title), ["About me", "Arrays"]);
  assert.equal(bundle.target, "claude-md");
  assert.deepEqual(bundle.edit, { text: "edited", base: "generated" });
  assert.equal(account.notes.find(n => n.title === "Arrays").starred, true);
  assert.equal(account.notes.find(n => n.title === "Arrays").collectionId, account.collections.find(c => c.name === "DSA").id);
  const again = mergeVault(account, guest);
  assert.deepEqual(again.added, { notes: 0, collections: 0, bundles: 0 });
  assert.equal(again.existing, 3);
  assert.deepEqual(again.vault, account);
  assert.deepEqual(applyAction(emptyVault(), actionSchema.parse({ kind: "merge", data: guest })).notes.length, 2);
});

test("importing a file adds only what's new and never replaces anything", () => {
  let vault = applyAction(emptyVault(), { kind: "create", fields: note("Style", "Short answers.") });
  const file = exportVault(vault);
  const id = vault.notes[0].id;
  vault = applyAction(vault, { kind: "star", id, starred: true });
  assert.deepEqual(mergeVault(vault, parseExport(file)).added, { notes: 0, collections: 0, bundles: 0 });
  vault = applyAction(vault, { kind: "edit", id, fields: note("Style", "Detailed answers.") });
  const merged = mergeVault(vault, parseExport(file));
  assert.deepEqual(merged.added, { notes: 1, collections: 0, bundles: 0 });
  assert.equal(merged.vault.notes.find(n => n.id === id).text, "Detailed answers.");
  assert.ok(merged.vault.notes.some(n => n.id !== id && n.text === "Short answers."));
  assert.equal(new Set(merged.vault.notes.map(n => n.id)).size, 2);
});

test("an imported saved context with a taken name gets a number, and an empty General isn't added", () => {
  let vault = applyAction(emptyVault(), { kind: "create", fields: note("A", "One.") });
  vault = applyAction(vault, { kind: "create", fields: note("B", "Two.") });
  vault = applyAction(vault, { kind: "bundle", name: "Work", noteIds: [vault.notes.find(n => n.title === "A").id] });
  let other = applyAction(emptyVault(), { kind: "create", fields: note("B", "Two.") });
  other = applyAction(other, { kind: "bundle", name: "work", noteIds: [other.notes[0].id] });
  const merged = mergeVault(vault, other).vault;
  assert.deepEqual(merged.bundles.map(b => b.name), ["Work", "work (2)"]);
  const renamed = { collections: [{ id: "mine", name: "Mine", color: "blue" }], notes: [], bundles: [] };
  assert.deepEqual(mergeVault(renamed, emptyVault()).vault, renamed);
});

test("imports that pass a limit or aren't exports are refused", () => {
  const full = { ...emptyVault(), notes: Array.from({ length: 500 }, (_, i) => ({ ...note("N" + i, "Text " + i), id: "n" + i, starred: false, updatedAt: i })) };
  const extra = applyAction(emptyVault(), { kind: "create", fields: note("New", "One more.") });
  assert.throws(() => mergeVault(full, extra), /500 notes/);
  assert.throws(() => parseExport("not json"), /isn't a Locked Notes export/);
  assert.throws(() => parseExport(JSON.stringify({ format: "locked-notes-export", data: { notes: [] } })), /changed or damaged/);
  assert.deepEqual(parseExport(exportVault(extra)), extra);
});

test("collections can be renamed, and deleted with their notes moved or deleted", () => {
  let vault = applyAction(emptyVault(), { kind: "collection", name: "Work", color: "blue" });
  const work = vault.collections.at(-1).id;
  vault = applyAction(vault, { kind: "create", fields: note("Role", "Backend.", work) });
  vault = applyAction(vault, { kind: "create", fields: note("Me", "Hi.") });
  vault = applyAction(vault, { kind: "bundle", name: "Only work", noteIds: [vault.notes.find(n => n.title === "Role").id] });
  vault = applyAction(vault, { kind: "bundle", name: "Both", noteIds: vault.notes.map(n => n.id) });
  const renamed = applyAction(vault, actionSchema.parse({ kind: "edit-collection", id: work, name: "Job", color: "gold" }));
  assert.deepEqual(renamed.collections.at(-1), { id: work, name: "Job", color: "gold" });
  assert.equal(renamed.notes.find(n => n.title === "Role").collectionId, work);
  assert.throws(() => applyAction(vault, { kind: "edit-collection", id: work, name: "general", color: "blue" }), /already exists/);
  const moved = applyAction(vault, actionSchema.parse({ kind: "remove-collection", id: work, moveTo: "general" }));
  assert.deepEqual(moved.collections.map(c => c.id), ["general"]);
  assert.equal(moved.notes.length, 2);
  assert.ok(moved.notes.every(n => n.collectionId === "general"));
  assert.equal(moved.bundles.length, 2);
  assert.throws(() => applyAction(vault, { kind: "remove-collection", id: work, moveTo: work }), /another collection/);
  const deleted = applyAction(vault, actionSchema.parse({ kind: "remove-collection", id: work }));
  assert.deepEqual(deleted.notes.map(n => n.title), ["Me"]);
  assert.deepEqual(deleted.bundles.map(b => b.name), ["Both"]);
  assert.equal(deleted.bundles[0].noteIds.length, 1);
  assert.equal(vaultSchema.safeParse(deleted).success, true);
  assert.throws(() => applyAction(deleted, { kind: "remove-collection", id: "general" }), /at least one collection/);
});

test("only the latest handoffs are kept, and notes changed to another type never count", () => {
  const handoff = (i, extra = {}) => ({ ...note("Handoff " + i, "Summary " + i), type: "Session", id: "h" + i, starred: false, updatedAt: i, ...extra });
  const kept = { ...handoff(0), type: "Context", title: "Kept forever" };
  let vault = { ...emptyVault(), notes: [kept, ...Array.from({ length: handoffLimit }, (_, i) => handoff(i + 1)), { ...note("Me", "Hi."), id: "n1", starred: false, updatedAt: 0 }] };
  vault = applyAction(vault, { kind: "bundle", name: "Old chat", noteIds: ["h1"] });
  vault = applyAction(vault, { kind: "bundle", name: "Mixed", noteIds: ["h1", "n1"] });
  assert.equal(vaultSchema.safeParse(vault).success, true);
  const next = applyAction(vault, actionSchema.parse({ kind: "create", fields: { ...note("Newest", "Latest summary."), type: "Session" } }));
  const left = next.notes.filter(n => n.type === "Session");
  assert.equal(left.length, handoffLimit);
  assert.ok(!next.notes.some(n => n.id === "h1"));
  assert.ok(next.notes.some(n => n.title === "Newest") && next.notes.some(n => n.id === "h2"));
  assert.ok(next.notes.some(n => n.id === "h0" && n.title === "Kept forever") && next.notes.some(n => n.id === "n1"));
  assert.deepEqual(next.bundles.map(b => [b.name, b.noteIds]), [["Mixed", ["n1"]]]);
  // Editing a non-handoff or importing never removes handoffs.
  assert.equal(applyAction(vault, { kind: "edit", id: "n1", fields: note("Me", "Hello.") }).notes.length, vault.notes.length);
  const imported = mergeVault(vault, { ...emptyVault(), notes: [handoff(99, { id: "x", text: "Imported." })] }).vault;
  assert.equal(imported.notes.filter(n => n.type === "Session").length, handoffLimit + 1);
  // Turning a note into a handoff counts as saving one.
  assert.equal(applyAction(vault, { kind: "edit", id: "n1", fields: { ...note("Me", "Hi."), type: "Session" } }).notes.filter(n => n.type === "Session").length, handoffLimit);
});

test("deleting a collection never deletes handoffs stored with it", () => {
  let vault = applyAction(emptyVault(), { kind: "collection", name: "Work", color: "blue" });
  const work = vault.collections.at(-1).id;
  vault = applyAction(vault, { kind: "create", fields: note("Role", "Backend.", work) });
  vault = applyAction(vault, { kind: "create", fields: { ...note("Chat", "Summary.", work), type: "Session" } });
  const deleted = applyAction(vault, { kind: "remove-collection", id: work });
  assert.deepEqual(deleted.notes.map(n => [n.title, n.collectionId]), [["Chat", "general"]]);
  assert.equal(vaultSchema.safeParse(deleted).success, true);
});

test("an unnamed handoff is titled from its Goal, or else the date and time", () => {
  const when = new Date(2026, 11, 13, 14, 32);
  assert.equal(handoffTitle("## Goal\nPlan the MCP server for Locked Notes.\n\n## Decisions made\n- TypeScript", when), "Plan the MCP server for Locked Notes");
  assert.equal(handoffTitle("**Goal:** Fix the login bug\n**Next steps:** test", when), "Fix the login bug");
  assert.equal(handoffTitle("1. Goals - Learn dynamic programming", when), "Learn dynamic programming");
  assert.equal(handoffTitle("Goal\n\n- Ship the handoff section", when), "Ship the handoff section");
  const long = handoffTitle("Goal: " + "build a very detailed plan ".repeat(10), when);
  assert.ok(long.length <= 81 && long.endsWith("…"));
  assert.match(handoffTitle("Please write a handoff summary of this conversation.", when), /^Handoff, .*2026, .*32/);
  assert.match(handoffTitle("Goal:\n", when), /^Handoff, /);
});

test("a saved context's copied text keeps preview edits and hides private details, like the builder", () => {
  let vault = applyAction(emptyVault(), { kind: "create", fields: note("Client", "We build for [[CLIENT: Acme Corp]].") });
  vault = applyAction(vault, { kind: "create", fields: note("Style", "Short answers.") });
  const client = vault.notes.find(n => n.title === "Client"), style = vault.notes.find(n => n.title === "Style");
  vault = applyAction(vault, { kind: "bundle", name: "Work", noteIds: [client.id], target: "project" });
  const plain = savedContextText(vault, vault.bundles[0]);
  assert.deepEqual(plain, { text: formatContext([client], vault.collections, "project", true), stale: false });
  assert.doesNotMatch(plain.text, /Acme/);
  const edited = plain.text + "\nAlways mention Acme Corp deadlines.";
  vault = applyAction(vault, { kind: "bundle", id: vault.bundles[0].id, name: "Work", noteIds: [client.id, style.id], target: "project", edit: { text: edited, base: plain.text } });
  const now = savedContextText(vault, vault.bundles[0]);
  assert.equal(now.stale, false);
  assert.match(now.text, /Always mention \[CLIENT\] deadlines\./);
  assert.match(now.text, /Short answers\./);
  assert.doesNotMatch(now.text, /Acme/);
  assert.equal(savedContextText(vault, vault.bundles[0], "chat").text, formatContext([client, style], vault.collections, "chat", true));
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

// AI activity: diffVault records what a change did; undoChange puts it back unless something changed since.
const aiNote = (title, text, extra = {}) => ({ title, text, type: "Context", collectionId: "general", icon: "layers", color: "mint", ...extra });
const change = (vault, ...actions) => actions.reduce((v, a) => applyAction(v, actionSchema.parse(a)), vault);

test("a recorded change describes itself and can be undone: created, edited and starred notes", () => {
  const start = change(emptyVault(), { kind: "create", fields: aiNote("About me", "City: Pune\nProjects: [[secret app]]") });
  const id = start.notes[0].id;
  const after = change(start, { kind: "edit", id, fields: aiNote("About me", "City: Pune\nProjects: [[secret app]]\n[[male]]") }, { kind: "star", id, starred: true },
    { kind: "create", fields: aiNote("Prefers dark mode", "Dark mode everywhere.") });
  const plan = changePlanSchema.parse(JSON.parse(JSON.stringify(diffVault(start, after))));
  assert.equal(plan.notes.length, 2);
  assert.equal(describeChange(plan), 'Edited note "About me" (text, starred); Created note "Prefers dark mode"');
  const undone = undoChange(after, plan);
  assert.deepEqual(undone, start);
  assert.ok(isEmptyChange(diffVault(start, undone)));
  // Through applyAction, as the website and server do.
  assert.deepEqual(change(after, { kind: "undo", plan }), start);
});

test("undo refuses when something the change touched was changed again afterwards", () => {
  const start = change(emptyVault(), { kind: "create", fields: aiNote("A", "one") });
  const id = start.notes[0].id;
  const after = change(start, { kind: "edit", id, fields: aiNote("A", "two") });
  const plan = diffVault(start, after);
  const later = change(after, { kind: "edit", id, fields: aiNote("A", "three") });
  assert.throws(() => undoChange(later, plan), /changed again afterwards/);
  // Unrelated changes don't block it, and key order (as Firestore returns maps) doesn't matter.
  const other = change(after, { kind: "create", fields: aiNote("B", "unrelated") });
  const reordered = { ...other, notes: other.notes.map(n => Object.fromEntries(Object.entries(n).reverse())) };
  assert.equal(undoChange(reordered, plan).notes.find(n => n.id === id).text, "one");
});

test("undoing a handoff save brings back the handoff it pushed out", () => {
  let vault = emptyVault();
  for (let i = 1; i <= handoffLimit; i++) vault = change(vault, { kind: "create", fields: aiNote("Handoff " + i, "Goal: " + i, { type: "Session", icon: "history", color: "blue" }) });
  vault = { ...vault, notes: vault.notes.map((n, i) => ({ ...n, updatedAt: 1000 - i })) };
  const after = change(vault, { kind: "create", fields: aiNote("Newest", "Goal: new", { type: "Session", icon: "history", color: "blue" }) });
  const plan = diffVault(vault, after);
  assert.equal(describeChange(plan), 'Saved handoff "Newest"; Removed the oldest handoff "Handoff 1"');
  const undone = undoChange(after, plan);
  assert.deepEqual(undone.notes.map(n => n.title).sort(), vault.notes.map(n => n.title).sort());
});

test("undo removes created collections and contexts, restores updated contexts, and keeps contexts consistent", () => {
  const start = change(emptyVault(), { kind: "create", fields: aiNote("A", "a") }, { kind: "create", fields: aiNote("B", "b") });
  const [b, a] = start.notes.map(n => n.id);
  const withContext = change(start, { kind: "bundle", name: "Me", noteIds: [a] });
  const after = change(withContext, { kind: "collection", name: "Work", color: "blue" }, { kind: "bundle", id: withContext.bundles[0].id, name: "Me", noteIds: [a, b], target: "project" });
  const plan = diffVault(withContext, after);
  assert.equal(describeChange(plan), 'Created collection "Work"; Updated saved context "Me"');
  assert.deepEqual(undoChange(after, plan), withContext);
  // A created collection that has notes now can't be removed by undo.
  const work = after.collections.find(c => c.name === "Work").id;
  const used = change(after, { kind: "create", fields: aiNote("C", "c", { collectionId: work }) });
  assert.throws(() => undoChange(used, diffVault(withContext, after)), /without a collection/);
  // Undoing a created note that the user then put in a context drops it from that context.
  const created = change(start, { kind: "create", fields: aiNote("New", "n") });
  const newId = created.notes[0].id;
  const inContext = change(created, { kind: "bundle", name: "Only new", noteIds: [newId] }, { kind: "bundle", name: "Mixed", noteIds: [a, newId] });
  const back = undoChange(inContext, diffVault(start, created));
  assert.deepEqual(back.bundles.map(x => [x.name, x.noteIds]), [["Mixed", [a]]]);
});
