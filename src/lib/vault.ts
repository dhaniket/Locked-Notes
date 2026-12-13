import { z } from "zod";

export const types = ["Preference", "Context", "Instruction", "Session"] as const;
/** Names shown to people. The stored value "Context" is shown as "Background" so it is not confused with building context,
    and "Session" is shown as "Handoff" because these notes come from Chat handoff. */
export const typeLabels: Record<typeof types[number], string> = { Preference: "Preference", Context: "Background", Instruction: "Instruction", Session: "Handoff" };
export const colors = ["violet", "mint", "peach", "blue", "pink", "gold"] as const;
export const icons = ["pen", "layers", "book", "code", "user", "list", "spark", "file", "history"] as const;
export const noteFields = z.object({
  title: z.string().trim().min(1).max(100),
  text: z.string().trim().min(1).max(16000),
  collectionId: z.string().min(1).max(70),
  type: z.enum(types),
  icon: z.enum(icons),
  color: z.enum(colors)
});
export type Note = z.infer<typeof noteFields> & { id: string; starred: boolean; updatedAt: number };
export type Collection = { id: string; name: string; color: typeof colors[number] };
/* Destinations for exported context. */
export const targets = ["chat", "project", "chatgpt", "claude-md", "agents-md"] as const;
export type Target = typeof targets[number];
/** A saved selection of notes. It stores note ids, so editing a note updates every bundle that uses it. */
/** A person's edit of a saved context's preview: the edited text and the generated text it was edited from. */
export type PreviewEdit = { text: string; base: string; revealed?: boolean };
export type Bundle = { id: string; name: string; noteIds: string[]; target?: Target; edit?: PreviewEdit };
export type Vault = { notes: Note[]; collections: Collection[]; bundles?: Bundle[] };
const bundleFields = { name: z.string().trim().min(1).max(45), noteIds: z.array(z.string().min(1).max(70)).min(1).max(500), target: z.enum(targets).optional() };
export const previewEditLimit = 20000;
const previewEdit = z.object({ text: z.string().max(previewEditLimit), base: z.string().max(previewEditLimit), revealed: z.boolean().optional() });
const collectionSchema = z.object({ id: z.string().min(1).max(70), name: z.string().trim().min(1).max(45), color: z.enum(colors) });
const noteSchema = noteFields.extend({ id: z.string().min(1), starred: z.boolean(), updatedAt: z.number().finite() });
const bundleSchema = z.object({ id: z.string().min(1).max(70), ...bundleFields, edit: previewEdit.optional() });
export const vaultSchema = z.object({
  collections: z.array(collectionSchema).min(1).max(100),
  notes: z.array(noteSchema).max(500),
  bundles: z.array(bundleSchema).max(50).optional()
}).refine(v => {
  const collections = new Set(v.collections.map(c => c.id));
  const bundles = v.bundles ?? [];
  return collections.size === v.collections.length && new Set(v.notes.map(n => n.id)).size === v.notes.length
    && new Set(bundles.map(b => b.id)).size === bundles.length
    && v.notes.every(n => collections.has(n.collectionId));
}, { message: "Vault contains duplicate identifiers or missing collections." });

/** What one change did to each item it touched (null: the item didn't exist), recorded so it can be undone. */
const changed = <T extends z.ZodType>(item: T) => z.object({ id: z.string().min(1).max(70), before: item.nullable(), after: item.nullable() });
export const changePlanSchema = z.object({
  notes: z.array(changed(noteSchema)).max(520),
  collections: z.array(changed(collectionSchema)).max(100),
  bundles: z.array(changed(bundleSchema)).max(60)
});
export type ChangePlan = z.infer<typeof changePlanSchema>;

export const actionSchema = z.discriminatedUnion("kind", [
  // merge: add everything new from another vault (a guest tab or an exported file); see mergeVault.
  z.object({ kind: z.literal("merge"), data: vaultSchema }),
  z.object({ kind: z.literal("create"), fields: noteFields, starred: z.boolean().optional() }),
  z.object({ kind: z.literal("edit"), id: z.string(), fields: noteFields }),
  z.object({ kind: z.literal("remove"), id: z.string() }),
  z.object({ kind: z.literal("star"), id: z.string(), starred: z.boolean() }),
  z.object({ kind: z.literal("collection"), name: z.string().trim().min(1).max(45), color: z.enum(colors) }),
  z.object({ kind: z.literal("edit-collection"), id: z.string(), name: z.string().trim().min(1).max(45), color: z.enum(colors) }),
  // remove-collection: its notes move to moveTo, or are deleted when moveTo is left out.
  z.object({ kind: z.literal("remove-collection"), id: z.string(), moveTo: z.string().optional() }),
  // edit: an object saves preview edits, null removes them, leaving it out keeps what is stored.
  z.object({ kind: z.literal("bundle"), id: z.string().optional(), ...bundleFields, edit: previewEdit.nullable().optional() }),
  z.object({ kind: z.literal("remove-bundle"), id: z.string() }),
  // undo: put back what an AI app changed (see undoChange).
  z.object({ kind: z.literal("undo"), plan: changePlanSchema })
]);
export type Action = z.infer<typeof actionSchema>;
export type Fields = z.infer<typeof noteFields>;

/** Every new vault (guest or account) starts with one General collection, which offers every template, and no notes. */
export function emptyVault(): Vault {
  return { collections: [{ id: "general", name: "General", color: "violet" }], notes: [], bundles: [] };
}

/** Fill-in-the-blank starting points for new notes. */
export const blank = "___";
export const templates: Array<{ key: string; label: string; collectionId: string; fields: Omit<Fields, "collectionId"> }> = [
  { key: "about", label: "About me", collectionId: "personal", fields: { title: "About me", type: "Context", icon: "user", color: "pink",
    text: "I am a ___.\nI work on ___.\nMy experience level: ___.\nTools and languages I use: ___." } },
  { key: "style", label: "My writing style", collectionId: "personal", fields: { title: "My writing style", type: "Preference", icon: "pen", color: "violet",
    text: "Keep answers ___ (short / detailed).\nUse ___ language (simple / technical).\nAvoid ___." } },
  { key: "education", label: "Education details", collectionId: "personal", fields: { title: "Education details", type: "Context", icon: "file", color: "gold",
    text: "I studied ___ at ___.\nI finished in ___.\nRelevant courses or certifications: ___." } },
  { key: "project", label: "Current project", collectionId: "work", fields: { title: "Current project", type: "Context", icon: "layers", color: "mint",
    text: "I'm building ___ using ___.\nThe goal is ___.\nRight now I'm working on ___." } },
  { key: "role", label: "My role and team", collectionId: "work", fields: { title: "My role and team", type: "Context", icon: "user", color: "mint",
    text: "I'm a ___ on a team of ___.\nWe use ___.\nMy main responsibilities: ___." } },
  { key: "learn", label: "How I like to learn", collectionId: "learning", fields: { title: "How I like to learn", type: "Preference", icon: "book", color: "peach",
    text: "Explain with ___ first (an example / the theory), then ___.\nGive me ___ (exercises / summaries) to practise." } },
  { key: "studying", label: "What I'm studying", collectionId: "learning", fields: { title: "What I'm studying", type: "Context", icon: "layers", color: "peach",
    text: "I'm learning ___ for ___.\nI already know ___.\nI find ___ hard." } },
  { key: "quiz", label: "Quiz me", collectionId: "learning", fields: { title: "Quiz me", type: "Instruction", icon: "list", color: "gold",
    text: "Ask me ___ questions on ___, one at a time.\nWait for my answer, then explain ___." } },
  { key: "review", label: "Code review checklist", collectionId: "work", fields: { title: "Code review checklist", type: "Instruction", icon: "code", color: "blue",
    text: "When reviewing my code, check:\n- ___\n- ___\nGroup feedback by ___." } }
];

/** Templates offered in a collection: only those whose home collection is in this vault.
    Inside one of those collections, just its own; on Overview and in collections people create, all available ones. */
export function templatesFor(collectionId: string | undefined, collections: Collection[]) {
  const available = templates.filter(t => collections.some(c => c.id === t.collectionId));
  const own = available.filter(t => t.collectionId === collectionId);
  return own.length ? own : available.length ? available : templates;
}
/** Sample notes. New vaults no longer start with them; they serve as test data and let imports
    recognise untouched samples in guest tabs saved by earlier versions of the app. */
export function starterVault(): Vault {
  const collections: Collection[] = [
    { id: "personal", name: "Personal", color: "violet" },
    { id: "work", name: "Work", color: "mint" },
    { id: "learning", name: "Learning", color: "peach" }
  ];
  const examples: Array<[string, string, string, Note["type"], Note["icon"], Note["color"], boolean]> = [
    ["My writing style", "Keep my writing clear, conversational, and concise. Use everyday words and short paragraphs. When editing a draft, keep my voice and explain any substantial changes.", "personal", "Preference", "pen", "violet", true],
    ["Project Atlas brief", "Atlas is a lightweight planning app for small, distributed teams. Prioritize simple onboarding, shared milestones, and a clear weekly view. Our first release is web-only.", "work", "Context", "layers", "mint", true],
    ["How I like to learn", "Start with a practical example, then explain the idea behind it. Give me one small exercise and let me try before you show a solution.", "learning", "Preference", "book", "peach", false],
    ["Code review checklist", "Review changes for readability, edge cases, and test coverage. Group feedback by priority and include a concrete example for each suggested change.", "work", "Instruction", "code", "blue", false],
    ["About me", "I’m a product designer at [[EMPLOYER: Northwind Studio]] who enjoys turning complex problems into simple experiences. Ground examples in user research, interface design, or everyday workflows.", "personal", "Context", "user", "pink", false],
    ["Meeting summaries", "Turn my meeting notes into decisions, open questions, and next steps. Include an owner and due date for each action when the notes provide them.", "work", "Instruction", "list", "gold", false],
    ["Atlas onboarding chat", "Goal: Design the first-run onboarding for Atlas.\nDecisions made: Three steps (create a team, invite members, add a first milestone). Email verification waits until after onboarding.\nCurrent state: Wireframes for steps 1 and 2 are done.\nOpen questions: Should invites support CSV upload?\nNext steps: Draft step 3 and write empty-state copy for the weekly view.", "work", "Session", "history", "blue", false]
  ];
  const bundles: Bundle[] = [{ id: "starter-bundle", name: "Work assistant", noteIds: ["starter-1", "starter-3", "starter-0"] }];
  return { collections, bundles, notes: examples.map(([title, text, collectionId, type, icon, color, starred], i) => ({
    title, text, collectionId, type, icon, color, starred, id: "starter-" + i, updatedAt: examples.length - i
  })) };
}

/** Handoffs live in their own section, not in collections. Only the latest ones are kept so they can't fill the vault. */
export const handoffLimit = 10;

/** Keeps the handoffLimit most recently saved handoffs and deletes older ones (and removes them from saved contexts).
    Notes whose type was changed away from Handoff are never counted. Runs when a handoff is saved, not on import. */
function trimHandoffs(state: Vault): Vault {
  const handoffs = state.notes.filter(n => n.type === "Session").sort((a, b) => b.updatedAt - a.updatedAt);
  if (handoffs.length <= handoffLimit) return state;
  const gone = new Set(handoffs.slice(handoffLimit).map(n => n.id));
  const next: Vault = { ...state, notes: state.notes.filter(n => !gone.has(n.id)) };
  if (state.bundles) next.bundles = state.bundles.map(b => ({ ...b, noteIds: b.noteIds.filter(id => !gone.has(id)) })).filter(b => b.noteIds.length);
  return next;
}

export function applyAction(state: Vault, action: Action): Vault {
  if (action.kind === "merge") return mergeVault(state, action.data).vault;
  if (action.kind === "undo") return undoChange(state, action.plan);
  if (action.kind === "collection") {
    if (state.collections.some(c => c.name.toLowerCase() === action.name.toLowerCase())) throw new Error("A collection with that name already exists.");
    if (state.collections.length >= 100) throw new Error("Your vault has reached its limit of 100 collections.");
    return { ...state, collections: [...state.collections, { id: crypto.randomUUID(), name: action.name, color: action.color }] };
  }
  if (action.kind === "edit-collection") {
    if (!state.collections.some(c => c.id === action.id)) throw new Error("This collection is no longer in your vault.");
    if (state.collections.some(c => c.id !== action.id && c.name.toLowerCase() === action.name.toLowerCase())) throw new Error("A collection with that name already exists.");
    return { ...state, collections: state.collections.map(c => c.id === action.id ? { ...c, name: action.name, color: action.color } : c) };
  }
  if (action.kind === "remove-collection") {
    if (!state.collections.some(c => c.id === action.id)) throw new Error("This collection is no longer in your vault.");
    if (state.collections.length <= 1) throw new Error("Your vault needs at least one collection.");
    const collections = state.collections.filter(c => c.id !== action.id);
    // Handoffs aren't shown in collections, so deleting a collection never deletes them; they're stored with another one.
    const keep = action.moveTo && collections.some(c => c.id === action.moveTo) ? action.moveTo : collections[0].id;
    state = { ...state, notes: state.notes.map(n => n.collectionId === action.id && n.type === "Session" ? { ...n, collectionId: keep } : n) };
    if (action.moveTo !== undefined) {
      if (action.moveTo === action.id || !collections.some(c => c.id === action.moveTo)) throw new Error("Choose another collection for these notes.");
      return { ...state, collections, notes: state.notes.map(n => n.collectionId === action.id ? { ...n, collectionId: action.moveTo! } : n) };
    }
    const gone = new Set(state.notes.filter(n => n.collectionId === action.id).map(n => n.id));
    const next: Vault = { ...state, collections, notes: state.notes.filter(n => !gone.has(n.id)) };
    // As when deleting a note: saved contexts lose the deleted notes, and contexts left empty are removed.
    if (state.bundles) next.bundles = state.bundles.map(b => ({ ...b, noteIds: b.noteIds.filter(id => !gone.has(id)) })).filter(b => b.noteIds.length);
    return next;
  }
  if (action.kind === "bundle") {
    const bundles = state.bundles ?? [];
    const noteIds = [...new Set(action.noteIds)].filter(id => state.notes.some(n => n.id === id));
    if (!noteIds.length) throw new Error("Select at least one note for this context.");
    if (bundles.some(b => b.id !== action.id && b.name.toLowerCase() === action.name.toLowerCase())) throw new Error("A saved context with that name already exists.");
    if (action.id) {
      if (!bundles.some(b => b.id === action.id)) throw new Error("This saved context is no longer in your vault.");
      return { ...state, bundles: bundles.map(b => {
        if (b.id !== action.id) return b;
        const { edit, ...rest } = b;
        return { ...(action.edit === undefined ? b : rest), name: action.name, noteIds, ...(action.target && { target: action.target }), ...(action.edit && { edit: action.edit }) };
      }) };
    }
    if (bundles.length >= 50) throw new Error("Your vault has reached its limit of 50 saved contexts.");
    return { ...state, bundles: [...bundles, { id: crypto.randomUUID(), name: action.name, noteIds, ...(action.target && { target: action.target }), ...(action.edit && { edit: action.edit }) }] };
  }
  if (action.kind === "remove-bundle") {
    if (!(state.bundles ?? []).some(b => b.id === action.id)) throw new Error("This saved context is no longer in your vault.");
    return { ...state, bundles: (state.bundles ?? []).filter(b => b.id !== action.id) };
  }
  if (action.kind === "create" || action.kind === "edit") {
    if (!state.collections.some(c => c.id === action.fields.collectionId)) throw new Error("Choose a collection in this workspace.");
  }
  if (action.kind === "create") {
    if (state.notes.length >= 500) throw new Error("Your vault has reached its limit of 500 notes.");
    const created = { ...state, notes: [{ ...action.fields, id: crypto.randomUUID(), starred: action.starred ?? false, updatedAt: Date.now() }, ...state.notes] };
    return action.fields.type === "Session" ? trimHandoffs(created) : created;
  }
  if (!state.notes.some(n => n.id === action.id)) throw new Error("This note is no longer in your vault.");
  if (action.kind === "remove") {
    const next: Vault = { ...state, notes: state.notes.filter(n => n.id !== action.id) };
    // Keep bundles consistent: drop the note from each bundle and drop bundles left empty.
    if (state.bundles) next.bundles = state.bundles.map(b => ({ ...b, noteIds: b.noteIds.filter(id => id !== action.id) })).filter(b => b.noteIds.length);
    return next;
  }
  const changed = { ...state, notes: state.notes.map(n => n.id !== action.id ? n : action.kind === "star"
    ? { ...n, starred: action.starred } : { ...n, ...action.fields, updatedAt: Date.now() }) };
  return action.kind === "edit" && action.fields.type === "Session" ? trimHandoffs(changed) : changed;
}

export function exportVault(vault: Vault, now = new Date()): string {
  return JSON.stringify({ format: "locked-notes-export", version: 1, exportedAt: now.toISOString(), data: vault }, null, 2);
}

export function mergeSelection(ids: string[], visibleIds: string[], select: boolean): string[] {
  const visible = new Set(visibleIds);
  return select ? [...new Set([...ids, ...visibleIds])] : ids.filter(id => !visible.has(id));
}

/** Prompt to paste into a long chat so the assistant writes a summary that can be saved as a Session note. */
export const handoffPrompt = "Please write a handoff summary of this conversation so I can continue it in a new chat. Use these headings: Goal, Decisions made, Current state, Open questions, Next steps. Include the facts, names, file names and code details needed to carry on. Keep it concise and leave out small talk.";

/** "Handoff, 13 Dec 2026, 14:32": the fallback title when a summary has no Goal line. */
export function defaultSessionTitle(now = new Date()) {
  return "Handoff, " + now.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) + ", " + now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** A title for a handoff the person didn't name: the summary's Goal (the handoff prompt asks for one), else the date and time. */
export function handoffTitle(summary: string, now = new Date()) {
  const lines = summary.split("\n");
  const at = lines.findIndex(l => /^[\s#>*_\-\d.)]*goals?\b/i.test(l));
  let goal = "";
  if (at >= 0) {
    goal = lines[at].replace(/^[\s#>*_\-\d.)]*goals?\b[\s*_]*[:\-–—]?[\s*_]*/i, "");
    if (!goal.trim()) goal = lines.slice(at + 1).find(l => l.trim()) ?? "";
  }
  goal = goal.replace(/[*_`#>]/g, "").replace(/^[\s\-•\d.)]+/, "").replace(/\s+/g, " ").trim().replace(/[.:;,]+$/, "");
  if (!goal) return defaultSessionTitle(now);
  if (goal.length <= 80) return goal;
  const cut = goal.slice(0, 80);
  return cut.slice(0, cut.lastIndexOf(" ") > 40 ? cut.lastIndexOf(" ") : 80).trimEnd() + "…";
}

export function contextText(notes: Note[]) {
  if (!notes.length) return "";
  const block = (n: Note) => "## " + n.title + "\n" + n.text;
  const sessions = notes.filter(n => n.type === "Session");
  const saved = notes.filter(n => n.type !== "Session");
  if (!sessions.length) return "Use the following saved context for this conversation.\n\n" + saved.map(block).join("\n\n");
  const intro = "Use the following saved context for this conversation. We are continuing earlier work: pick up from \"Where we left off\" without repeating it back to me, and ask if anything important is missing.";
  return [intro, ...saved.map(block), "# Where we left off", ...sessions.map(block)].join("\n\n");
}


export type MergeResult = { vault: Vault; added: { notes: number; collections: number; bundles: number }; existing: number };

/** Adds everything new from another vault (a guest tab carried over on sign-in, or an exported file) without changing
    anything already here. A note counts as already here when a note in the collection of the same name has the same title,
    text and type; star, color and icon don't matter. A note that changed since is added as a separate note. Collections are
    matched by name. Saved contexts keep their notes, destination and edits; one with the same name and notes is skipped,
    a different one with a taken name becomes "Name (2)". Throws, changing nothing, if the result would pass a limit. */
export function mergeVault(state: Vault, incoming: Vault): MergeResult {
  const collections = [...state.collections];
  const added = { notes: 0, collections: 0, bundles: 0 };
  let existing = 0;
  const collectionFor = new Map<string, string>();
  const used = new Set(incoming.notes.map(n => n.collectionId));
  for (const c of incoming.collections) {
    const match = collections.find(x => x.name.toLowerCase() === c.name.toLowerCase());
    if (match) { collectionFor.set(c.id, match.id); continue; }
    // Every vault starts with an empty General; don't bring that over on its own.
    if (c.id === "general" && !used.has(c.id)) continue;
    const id = collections.some(x => x.id === c.id) ? crypto.randomUUID() : c.id;
    collections.push({ ...c, id });
    collectionFor.set(c.id, id);
    added.collections++;
  }
  if (collections.length > 100) throw new Error("This would go past the limit of 100 collections, so nothing was added.");
  const notes = [...state.notes];
  const fresh: Note[] = [];
  const noteFor = new Map<string, string>();
  for (const n of incoming.notes) {
    const collectionId = collectionFor.get(n.collectionId)!;
    const same = [...fresh, ...notes].find(x => x.collectionId === collectionId && x.title === n.title && x.text === n.text && x.type === n.type);
    if (same) { noteFor.set(n.id, same.id); existing++; continue; }
    const id = [...fresh, ...notes].some(x => x.id === n.id) ? crypto.randomUUID() : n.id;
    fresh.push({ ...n, id, collectionId });
    noteFor.set(n.id, id);
    added.notes++;
  }
  if (notes.length + fresh.length > 500) throw new Error("This would go past the limit of 500 notes, so nothing was added.");
  const bundles = [...(state.bundles ?? [])];
  for (const b of incoming.bundles ?? []) {
    const noteIds = [...new Set(b.noteIds.map(id => noteFor.get(id)).filter((id): id is string => !!id))];
    if (!noteIds.length) continue;
    if (bundles.some(x => x.name.toLowerCase() === b.name.toLowerCase() && x.noteIds.join() === noteIds.join())) { existing++; continue; }
    let name = b.name;
    for (let i = 2; bundles.some(x => x.name.toLowerCase() === name.toLowerCase()); i++) name = b.name.slice(0, 45 - String(i).length - 3).trimEnd() + " (" + i + ")";
    bundles.push({ ...b, id: bundles.some(x => x.id === b.id) ? crypto.randomUUID() : b.id, name, noteIds });
    added.bundles++;
  }
  if (bundles.length > 50) throw new Error("This would go past the limit of 50 saved contexts, so nothing was added.");
  return { vault: { ...state, collections, notes: [...fresh, ...notes], bundles }, added, existing };
}

/** Reads a file made by Export vault. Throws a message for people if it isn't one. */
export function parseExport(text: string): Vault {
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new Error("This file isn't a Locked Notes export. Choose the .json file made by Export vault."); }
  const data = (json as { format?: string; data?: unknown })?.format === "locked-notes-export" ? (json as { data: unknown }).data : json;
  const parsed = vaultSchema.safeParse(data);
  if (!parsed.success) throw new Error("This file isn't a Locked Notes export, or it was changed or damaged. Nothing was added.");
  return parsed.data;
}

/** "3 notes, 1 collection and 2 saved contexts" */
export function describeAdded(added: MergeResult["added"]) {
  const parts = [[added.notes, "note"], [added.collections, "collection"], [added.bundles, "saved context"]]
    .filter(([n]) => n).map(([n, word]) => n + " " + word + (n === 1 ? "" : "s"));
  return parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts.at(-1) : parts[0] ?? "";
}


/* Private details: wrap text in [[ ]] to keep it out of copied context.
   [[Acme Corp]] becomes [PRIVATE]; [[CLIENT: Acme Corp]] becomes [CLIENT]. */
const privatePattern = /\[\[\s*(?:([A-Za-z][A-Za-z0-9 _-]{0,29}?)\s*:\s*)?([^\[\]\s][^\[\]]*?)\s*\]\]/g;
export function redactPrivate(text: string) {
  return text.replace(privatePattern, (_match, label?: string) => "[" + (label ? label.trim().toUpperCase().replace(/[\s-]+/g, "_") : "PRIVATE") + "]");
}
export function revealPrivate(text: string) {
  return text.replace(privatePattern, (_match, _label, value: string) => value);
}
/** The hidden values in a text with their placeholders, e.g. "Acme Corp" → "[CLIENT]" from [[CLIENT: Acme Corp]]. */
export function privateValues(text: string) {
  return [...text.matchAll(privatePattern)].map(m => ({ value: m[2].trim(), placeholder: redactPrivate(m[0]) })).filter(p => p.value);
}
/** Replace every whole-word occurrence of the given private values with their placeholders (longest values first).
    One pass, so a placeholder already inserted (e.g. [CLIENT]) is never matched by another value (e.g. "client"). */
export function hideValues(text: string, values: Array<{ value: string; placeholder: string }>) {
  if (!values.length) return text;
  const sorted = [...values].sort((a, b) => b.value.length - a.value.length);
  const pattern = new RegExp("(?<![\\p{L}\\p{N}])(?:" + sorted.map(p => p.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")(?![\\p{L}\\p{N}])", "giu");
  return text.replace(pattern, match => sorted.find(p => p.value.toLowerCase() === match.toLowerCase())?.placeholder ?? match);
}
/* Hiding edits made while private details were shown. The revealed preview is generated with markers around each
   private value, so a later edit can be compared with it and whatever replaced a private value is hidden too. */
const markStart = "\uE000", markMid = "\uE001", markEnd = "\uE002";
const markedPattern = /\uE000([^\uE001]*)\uE001([^\uE002]*)\uE002/g;
/** The preview with private details shown, with each private value wrapped in markers that carry its placeholder. */
export function formatMarked(notes: Note[], collections: Collection[], target: Target) {
  const mark = (text: string) => text.replace(privatePattern, (match, _label, value: string) => markStart + redactPrivate(match) + markMid + value + markEnd);
  return formatContext(notes.map(n => ({ ...n, title: mark(n.title), text: mark(n.text) })), collections, target, false);
}
export const unmark = (marked: string) => marked.replace(markedPattern, "$2");
const hideMarked = (marked: string) => marked.replace(markedPattern, "$1");
/** Hide private values in edited (a change of the unmarked text of marked), including any text typed in place of one. */
// Words, runs of whitespace and single punctuation marks, so "Berlin." splits the same way inside and outside a private value.
const tokenPattern = /(\s+|[^\p{L}\p{N}\s])/u;
function hideTokens(marked: string, edited: string) {
  // Tokens of the revealed text, each tagged with the private span (index) it belongs to.
  const spans: string[] = [];
  const oldTokens: Array<{ text: string; span: number }> = [];
  let last = 0;
  for (const m of marked.matchAll(markedPattern)) {
    for (const t of marked.slice(last, m.index).split(tokenPattern)) if (t) oldTokens.push({ text: t, span: -1 });
    spans.push(m[1]);
    for (const t of m[2].split(tokenPattern)) if (t) oldTokens.push({ text: t, span: spans.length - 1 });
    last = m.index + m[0].length;
  }
  for (const t of marked.slice(last).split(tokenPattern)) if (t) oldTokens.push({ text: t, span: -1 });
  const newTokens = edited.split(tokenPattern).filter(Boolean);
  const hunks = lineHunks(oldTokens.map(t => t.text), newTokens);
  if (!hunks) return null;
  const out: string[] = [], emitted = new Set<number>();
  const emitSpan = (span: number) => { if (!emitted.has(span)) { emitted.add(span); out.push(spans[span]); } };
  let i = 0;
  for (const h of [...hunks, { start: oldTokens.length, end: oldTokens.length, lines: [] }]) {
    while (i < h.start) { const t = oldTokens[i++]; if (t.span < 0) out.push(t.text); else emitSpan(t.span); }
    if (i === oldTokens.length && !h.lines.length) break;
    const removed = oldTokens.slice(h.start, h.end);
    const inside = !removed.length && h.start > 0 && h.start < oldTokens.length && oldTokens[h.start - 1].span >= 0 && oldTokens[h.start - 1].span === oldTokens[h.start].span;
    const touched = new Set(removed.filter(t => t.span >= 0).map(t => t.span));
    if (inside) touched.add(oldTokens[h.start].span);
    // Text typed in place of (or inside) a private value is hidden as that value; deleting a value outright removes it.
    if (!touched.size) out.push(...h.lines);
    else if (h.lines.length) touched.forEach(emitSpan);
    else touched.forEach(s => emitted.add(s));
    i = h.end;
  }
  return out.join("");
}
/** The edited preview with private details hidden, for an edit made while they were shown (marked: current revealed preview). */
export function hideRevealedEdit(marked: string, edited: string, values: Array<{ value: string; placeholder: string }>) {
  const markedLines = marked.split("\n"), editedLines = edited.split("\n");
  const hunks = lineHunks(markedLines.map(unmark), editedLines);
  if (!hunks) return hideValues(edited, values);
  const out: string[] = [];
  let i = 0;
  for (const h of hunks) {
    while (i < h.start) out.push(hideMarked(markedLines[i++]));
    if (h.lines.length) out.push(h.end > h.start ? hideTokens(markedLines.slice(h.start, h.end).join("\n"), h.lines.join("\n")) ?? h.lines.join("\n") : h.lines.join("\n"));
    i = h.end;
  }
  while (i < markedLines.length) out.push(hideMarked(markedLines[i++]));
  return hideValues(out.join("\n"), values);
}
export function countPrivate(text: string) {
  return text.match(privatePattern)?.length ?? 0;
}

export const targetInfo: Record<Target, { label: string; hint: string; limit?: number; file?: string }> = {
  chat: { label: "New chat message", hint: "Paste it as the first message of a new chat." },
  project: { label: "Claude Project instructions", hint: "Paste it into a Claude Project's instructions, so every chat in that project starts with it." },
  chatgpt: { label: "ChatGPT custom instructions", limit: 1500, hint: "Paste it into ChatGPT's custom instructions in Settings → Personalization." },
  "claude-md": { label: "CLAUDE.md file", file: "CLAUDE.md", hint: "Save it in a project folder for Claude Code." },
  "agents-md": { label: "AGENTS.md file", file: "AGENTS.md", hint: "Save it in a project folder for Codex, Cursor and other coding agents." }
};
const sections: Array<[Note["type"], string]> = [["Context", "About me and my work"], ["Preference", "Preferences"], ["Instruction", "Instructions"], ["Session", "Where we left off"]];
export const placeholderNote = "Words in square brackets, such as [CLIENT], are private placeholders. Keep them as written.";

export function formatContext(notes: Note[], collections: Collection[], target: Target, hidePrivate = true): string {
  if (!notes.length) return "";
  const clean = notes.map(n => hidePrivate ? { ...n, title: redactPrivate(n.title), text: redactPrivate(n.text) } : { ...n, title: revealPrivate(n.title), text: revealPrivate(n.text) });
  const hidden = hidePrivate && notes.some(n => countPrivate(n.title) + countPrivate(n.text) > 0);
  const footer = hidden && (target === "chat" || target === "project") ? "\n\n" + placeholderNote : "";
  if (target === "chat") return contextText(clean) + footer;
  const groups = sections.map(([type, heading]) => [heading, clean.filter(n => n.type === type)] as const).filter(([, items]) => items.length);
  if (target === "chatgpt") return groups.map(([heading, items]) => heading + ":\n" + items.map(n => "- " + n.title + ": " + n.text.replace(/\s*\n\s*/g, " ")).join("\n")).join("\n\n");
  const [h1, h2] = target === "project" ? ["# ", "## "] : ["## ", "### "];
  const body = groups.map(([heading, items]) => h1 + heading + "\n\n" + items.map(n => h2 + n.title + "\n" + n.text).join("\n\n")).join("\n\n");
  if (target === "project") return body + footer;
  return "# " + targetInfo[target].file + "\n\nContext and preferences exported from Locked Notes. Edit the notes there and export again to update this file.\n\n" + body + "\n";
}

type Hunk = { start: number; end: number; lines: string[] };
/** Line hunks that turn a into b (each replaces a[start..end) with lines), from a longest-common-subsequence diff. */
function lineHunks(a: string[], b: string[]): Hunk[] | null {
  const n = a.length, m = b.length;
  if (n * m > 2_000_000) return null;
  const L = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const hunks: Hunk[] = [];
  let i = 0, j = 0, cur: Hunk | null = null;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { if (cur) { hunks.push(cur); cur = null; } i++; j++; }
    else if (j < m && (i === n || L[i][j + 1] >= L[i + 1][j])) { cur ??= { start: i, end: i, lines: [] }; cur.lines.push(b[j]); j++; }
    else { cur ??= { start: i, end: i, lines: [] }; cur.end = i + 1; i++; }
  }
  if (cur) hunks.push(cur);
  return hunks;
}
/** Index of the only place seq occurs in lines, or -1 if it occurs nowhere or more than once. */
function uniqueAt(lines: string[], seq: string[]) {
  let found = -1;
  for (let i = 0; i + seq.length <= lines.length; i++) {
    if (seq.every((s, k) => lines[i + k] === s)) { if (found >= 0) return -1; found = i; }
  }
  return found;
}
/** Apply the change base → changed to target, placing each hunk by up to 3 lines of surrounding text. */
function applyChange(base: string, changed: string, target: string): string | null {
  const a = base.split("\n"), t = target.split("\n");
  const hunks = lineHunks(a, changed.split("\n"));
  if (!hunks) return null;
  const edits: Array<{ pos: number; len: number; lines: string[] }> = [];
  for (const h of hunks) {
    const removed = a.slice(h.start, h.end), before = a.slice(Math.max(0, h.start - 3), h.start), after = a.slice(h.end, h.end + 3);
    // Try the text on both sides, then either side alone (the other side may itself have been edited).
    let pos = -1;
    if (removed.length) {
      for (const [pre, post] of [[before, after], [before, []], [[], after]] as const) {
        if (!pre.length && !post.length) continue;
        const at = uniqueAt(t, [...pre, ...removed, ...post]);
        if (at >= 0) { pos = at + pre.length; break; }
      }
    } else if (!before.length && !after.length) pos = t.length;
    else {
      const at = before.length ? uniqueAt(t, before) : -1;
      pos = at >= 0 ? at + before.length : after.length ? uniqueAt(t, after) : -1;
      // A new block (starting with a blank line) goes after any lines the person attached directly below the anchor,
      // so text typed right under a note stays with that note.
      if (at >= 0 && h.lines[0] === "") while (pos < t.length && t[pos] !== "" && !(after.length && t[pos] === after[0])) pos++;
    }
    if (pos < 0) return null;
    edits.push({ pos, len: removed.length, lines: h.lines });
  }
  edits.sort((x, y) => x.pos - y.pos);
  for (let k = 1; k < edits.length; k++) if (edits[k - 1].pos + edits[k - 1].len > edits[k].pos) return null;
  for (const e of edits.reverse()) t.splice(e.pos, e.len, ...e.lines);
  return t.join("\n");
}
/** Carry a person's edit of generated text (base → mine) over to newly generated text (next).
    First the note changes (base → next) are applied to the edited text, so every edit stays where it is;
    if that can't be placed, the edits are applied to the new text instead. Returns null when neither works,
    e.g. the person edited a note that was then removed. */
/** What Copy gives for a saved context with private details hidden, as in the context builder: its notes formatted for
    the destination, with the person's preview edits carried over. Edits belong to the saved destination, so asking for
    another destination gives the plain formatted notes. stale: the edits couldn't be carried over to the current notes,
    so the edited text is used as it was saved. Used by the MCP server. */
export function savedContextText(vault: Vault, bundle: Bundle, target: Target = bundle.target ?? "chat"): { text: string; stale: boolean } {
  const selected = bundle.noteIds.map(id => vault.notes.find(n => n.id === id)).filter((n): n is Note => !!n);
  const content = formatContext(selected, vault.collections, target, true);
  const edit = bundle.edit;
  if (!edit || target !== (bundle.target ?? "chat")) return { text: content, stale: false };
  const allSecrets = vault.notes.flatMap(n => [...privateValues(n.title), ...privateValues(n.text)]);
  if (edit.revealed && allSecrets.length) {
    const marked = formatMarked(selected, vault.collections, target);
    const revealedNow = unmark(marked);
    const rev = edit.base === revealedNow ? edit.text : rebaseEdit(edit.base, edit.text, revealedNow);
    let text = rev === null ? hideValues(edit.text, allSecrets) : hideRevealedEdit(marked, rev, allSecrets);
    if (content.endsWith(placeholderNote) && !text.includes(placeholderNote)) text += "\n\n" + placeholderNote;
    return { text, stale: rev === null };
  }
  const secrets = selected.flatMap(n => [...privateValues(n.title), ...privateValues(n.text)]);
  const rebased = edit.base === content ? edit.text : rebaseEdit(edit.base, edit.text, content);
  const text = rebased ?? edit.text;
  return { text: secrets.length ? hideValues(text, secrets) : text, stale: rebased === null };
}

export function rebaseEdit(base: string, mine: string, next: string): string | null {
  if (mine === base) return next;
  if (next === base) return mine;
  return applyChange(base, next, mine) ?? applyChange(base, mine, next);
}

/** The private detail at the cursor, or overlapping the selection, so it can be turned back into plain text. */
export function privateSpanAt(text: string, start: number, end = start) {
  for (const m of text.matchAll(privatePattern)) {
    const from = m.index, to = from + m[0].length;
    const hit = start === end ? start > from && start < to : start < to && end > from;
    if (hit) return { start: from, end: to, value: m[2] };
  }
  return undefined;
}

/* AI activity. When an AI app changes the vault, the server records what each touched item looked like before and
   after (diffVault). The person can undo it (undoChange) as long as those items haven't changed since. */

/** Compares two values whatever the order of their keys (Firestore doesn't keep key order). */
function same(a: unknown, b: unknown) {
  const sorted = (_key: string, value: unknown) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0)) : value;
  return JSON.stringify(a ?? null, sorted) === JSON.stringify(b ?? null, sorted);
}

/** Every item that differs between two versions of a vault, with both versions. */
export function diffVault(before: Vault, after: Vault): ChangePlan {
  const diff = <T extends { id: string }>(was: T[], now: T[]) => [...new Set([...was, ...now].map(item => item.id))].flatMap(id => {
    const a = was.find(item => item.id === id) ?? null, b = now.find(item => item.id === id) ?? null;
    return same(a, b) ? [] : [{ id, before: a, after: b }];
  });
  return { notes: diff(before.notes, after.notes), collections: diff(before.collections, after.collections), bundles: diff(before.bundles ?? [], after.bundles ?? []) };
}

export const isEmptyChange = (plan: ChangePlan) => !plan.notes.length && !plan.collections.length && !plan.bundles.length;

/** One readable line about a change, with private details hidden, e.g. Edited note "About me" (text, starred). */
export function describeChange(plan: ChangePlan): string {
  const title = (n: Note) => "\"" + redactPrivate(n.title) + "\"";
  const parts: string[] = [];
  // Removals last: they follow from the rest (a new handoff pushing out the oldest).
  for (const { before, after } of [...plan.notes].sort((x, y) => Number(!x.after) - Number(!y.after))) {
    if (!before && after) parts.push((after.type === "Session" ? "Saved handoff " : "Created note ") + title(after));
    else if (before && !after) parts.push((before.type === "Session" ? "Removed the oldest handoff " : "Removed note ") + title(before));
    else if (before && after) {
      const what = [before.text !== after.text && "text", before.title !== after.title && "renamed from " + title(before), before.type !== after.type && "type",
        before.collectionId !== after.collectionId && "moved", before.starred !== after.starred && (after.starred ? "starred" : "unstarred")].filter(Boolean);
      parts.push("Edited note " + title(after) + (what.length ? " (" + what.join(", ") + ")" : ""));
    }
  }
  for (const { before, after } of plan.collections) parts.push((!before ? "Created" : !after ? "Removed" : "Edited") + " collection \"" + (after ?? before)!.name + "\"");
  for (const { before, after } of plan.bundles) parts.push((!before ? "Created" : !after ? "Removed" : "Updated") + " saved context \"" + (after ?? before)!.name + "\"");
  return parts.join("; ") || "No changes";
}

const changedSince = "Something this change touched was changed again afterwards, so it can't be undone. Edit it yourself instead.";
/** Puts back what a change did. Refuses if any item it touched has changed since, so newer work is never overwritten. */
export function undoChange(state: Vault, plan: ChangePlan): Vault {
  function restore<T extends { id: string }>(list: T[], changes: Array<{ id: string; before: T | null; after: T | null }>) {
    let next = [...list];
    for (const { id, before, after } of changes) {
      const current = next.find(item => item.id === id) ?? null;
      if (!same(current, after)) throw new Error(changedSince);
      next = !before ? next.filter(item => item.id !== id) : current ? next.map(item => item.id === id ? before : item) : [...next, before];
    }
    return next;
  }
  const collections = restore(state.collections, plan.collections);
  const notes = restore(state.notes, plan.notes);
  if (!collections.length) throw new Error("Your vault needs at least one collection.");
  const collectionIds = new Set(collections.map(c => c.id));
  if (notes.some(n => !collectionIds.has(n.collectionId))) throw new Error("Undoing this would leave notes without a collection. Move them to another collection first.");
  if (notes.length > 500) throw new Error("Your vault has reached its limit of 500 notes.");
  // As when deleting a note: saved contexts lose notes that are gone, and contexts left empty are removed.
  const noteIds = new Set(notes.map(n => n.id));
  const bundles = restore(state.bundles ?? [], plan.bundles).map(b => ({ ...b, noteIds: b.noteIds.filter(id => noteIds.has(id)) })).filter(b => b.noteIds.length);
  return { ...state, collections, notes, ...(state.bundles || bundles.length ? { bundles } : {}) };
}
