import { z } from "zod";

export const types = ["Preference", "Context", "Instruction", "Session"] as const;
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
/** A saved selection of notes. It stores note ids, so editing a note updates every bundle that uses it. */
export type Bundle = { id: string; name: string; noteIds: string[] };
export type Vault = { notes: Note[]; collections: Collection[]; bundles?: Bundle[] };
const bundleFields = { name: z.string().trim().min(1).max(45), noteIds: z.array(z.string().min(1).max(70)).min(1).max(500) };
export const vaultSchema = z.object({
  collections: z.array(z.object({ id: z.string().min(1).max(70), name: z.string().trim().min(1).max(45), color: z.enum(colors) })).min(1).max(100),
  notes: z.array(noteFields.extend({ id: z.string().min(1), starred: z.boolean(), updatedAt: z.number().finite() })).max(500),
  bundles: z.array(z.object({ id: z.string().min(1).max(70), ...bundleFields })).max(50).optional()
}).refine(v => {
  const collections = new Set(v.collections.map(c => c.id));
  const bundles = v.bundles ?? [];
  return collections.size === v.collections.length && new Set(v.notes.map(n => n.id)).size === v.notes.length
    && new Set(bundles.map(b => b.id)).size === bundles.length
    && v.notes.every(n => collections.has(n.collectionId));
}, { message: "Vault contains duplicate identifiers or missing collections." });

const importNote = noteFields.extend({ collectionName: z.string().trim().min(1).max(45), collectionColor: z.enum(colors), starred: z.boolean() });
export const actionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("import"), notes: z.array(importNote).min(1).max(500) }),
  z.object({ kind: z.literal("create"), fields: noteFields }),
  z.object({ kind: z.literal("edit"), id: z.string(), fields: noteFields }),
  z.object({ kind: z.literal("remove"), id: z.string() }),
  z.object({ kind: z.literal("star"), id: z.string(), starred: z.boolean() }),
  z.object({ kind: z.literal("collection"), name: z.string().trim().min(1).max(45), color: z.enum(colors) }),
  z.object({ kind: z.literal("bundle"), id: z.string().optional(), ...bundleFields }),
  z.object({ kind: z.literal("remove-bundle"), id: z.string() })
]);
export type Action = z.infer<typeof actionSchema>;
export type Fields = z.infer<typeof noteFields>;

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

export function applyAction(state: Vault, action: Action): Vault {
  if (action.kind === "import") {
    let next = state;
    for (const { collectionName, collectionColor, starred, ...fields } of action.notes) {
      let collection = next.collections.find(c => c.name.toLowerCase() === collectionName.toLowerCase());
      if (!collection) {
        next = applyAction(next, { kind: "collection", name: collectionName, color: collectionColor });
        collection = next.collections[next.collections.length - 1];
      }
      if (next.notes.some(n => n.collectionId === collection.id && n.title === fields.title && n.text === fields.text && n.type === fields.type && n.icon === fields.icon && n.color === fields.color && n.starred === starred)) continue;
      next = applyAction(next, { kind: "create", fields: { ...fields, collectionId: collection.id } });
      if (starred) next.notes[0].starred = true;
    }
    return next;
  }
  if (action.kind === "collection") {
    if (state.collections.some(c => c.name.toLowerCase() === action.name.toLowerCase())) throw new Error("A collection with that name already exists.");
    if (state.collections.length >= 100) throw new Error("Your vault has reached its limit of 100 collections.");
    return { ...state, collections: [...state.collections, { id: crypto.randomUUID(), name: action.name, color: action.color }] };
  }
  if (action.kind === "bundle") {
    const bundles = state.bundles ?? [];
    const noteIds = [...new Set(action.noteIds)].filter(id => state.notes.some(n => n.id === id));
    if (!noteIds.length) throw new Error("Select at least one note for this bundle.");
    if (bundles.some(b => b.id !== action.id && b.name.toLowerCase() === action.name.toLowerCase())) throw new Error("A bundle with that name already exists.");
    if (action.id) {
      if (!bundles.some(b => b.id === action.id)) throw new Error("This bundle is no longer in your vault.");
      return { ...state, bundles: bundles.map(b => b.id === action.id ? { ...b, name: action.name, noteIds } : b) };
    }
    if (bundles.length >= 50) throw new Error("Your vault has reached its limit of 50 bundles.");
    return { ...state, bundles: [...bundles, { id: crypto.randomUUID(), name: action.name, noteIds }] };
  }
  if (action.kind === "remove-bundle") {
    if (!(state.bundles ?? []).some(b => b.id === action.id)) throw new Error("This bundle is no longer in your vault.");
    return { ...state, bundles: (state.bundles ?? []).filter(b => b.id !== action.id) };
  }
  if (action.kind === "create" || action.kind === "edit") {
    if (!state.collections.some(c => c.id === action.fields.collectionId)) throw new Error("Choose a collection in this workspace.");
  }
  if (action.kind === "create") {
    if (state.notes.length >= 500) throw new Error("Your vault has reached its limit of 500 notes.");
    return { ...state, notes: [{ ...action.fields, id: crypto.randomUUID(), starred: false, updatedAt: Date.now() }, ...state.notes] };
  }
  if (!state.notes.some(n => n.id === action.id)) throw new Error("This note is no longer in your vault.");
  if (action.kind === "remove") {
    const next: Vault = { ...state, notes: state.notes.filter(n => n.id !== action.id) };
    // Keep bundles consistent: drop the note from each bundle and drop bundles left empty.
    if (state.bundles) next.bundles = state.bundles.map(b => ({ ...b, noteIds: b.noteIds.filter(id => id !== action.id) })).filter(b => b.noteIds.length);
    return next;
  }
  return { ...state, notes: state.notes.map(n => n.id !== action.id ? n : action.kind === "star"
    ? { ...n, starred: action.starred } : { ...n, ...action.fields, updatedAt: Date.now() }) };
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

export function defaultSessionTitle(now = new Date()) {
  return "Chat handoff, " + now.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** Notes to start a new chat from a session: the session itself plus starred non-session notes. */
export function continueSelection(notes: Note[], sessionId: string): string[] {
  return [sessionId, ...notes.filter(n => n.starred && n.type !== "Session" && n.id !== sessionId).map(n => n.id)];
}

export function contextText(notes: Note[], collections: Collection[]) {
  if (!notes.length) return "";
  const block = (n: Note) => "## " + n.title + "\n" + n.type + " · " + (collections.find(c => c.id === n.collectionId)?.name ?? "Notes") + "\n" + n.text;
  const sessions = notes.filter(n => n.type === "Session");
  const saved = notes.filter(n => n.type !== "Session");
  if (!sessions.length) return "Use the following saved context for this conversation.\n\n" + saved.map(block).join("\n\n");
  const intro = "Use the following saved context for this conversation. We are continuing earlier work: pick up from \"Where we left off\" without repeating it back to me, and ask if anything important is missing.";
  return [intro, ...saved.map(block), "# Where we left off", ...sessions.map(block)].join("\n\n");
}


export function editedDemoNotes(vault: Vault): Extract<Action, { kind: "import" }>["notes"] {
  const originals = starterVault().notes;
  return vault.notes.filter(n => {
    const original = originals.find(o => o.id === n.id);
    return !original || n.title !== original.title || n.text !== original.text || n.collectionId !== original.collectionId || n.type !== original.type || n.color !== original.color || n.icon !== original.icon || n.starred !== original.starred;
  }).map(n => {
    const c = vault.collections.find(item => item.id === n.collectionId)!;
    return { ...n, collectionName: c.name, collectionColor: c.color };
  });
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
export function countPrivate(text: string) {
  return text.match(privatePattern)?.length ?? 0;
}

/* Destinations for exported context. */
export const targets = ["chat", "project", "chatgpt", "claude-md", "agents-md"] as const;
export type Target = typeof targets[number];
export const targetInfo: Record<Target, { label: string; hint: string; limit?: number; file?: string }> = {
  chat: { label: "New chat message", hint: "Paste it as the first message of a new chat." },
  project: { label: "Claude Project instructions", hint: "Paste it into a Claude Project's instructions, so every chat in that project starts with it." },
  chatgpt: { label: "ChatGPT custom instructions", limit: 1500, hint: "Paste it into ChatGPT's custom instructions in Settings → Personalization." },
  "claude-md": { label: "CLAUDE.md file", file: "CLAUDE.md", hint: "Save it in a project folder for Claude Code." },
  "agents-md": { label: "AGENTS.md file", file: "AGENTS.md", hint: "Save it in a project folder for Codex, Cursor and other coding agents." }
};
const sections: Array<[Note["type"], string]> = [["Context", "About me and my work"], ["Preference", "Preferences"], ["Instruction", "Instructions"], ["Session", "Where we left off"]];
const placeholderNote = "Words in square brackets, such as [CLIENT], are private placeholders. Keep them as written.";

export function formatContext(notes: Note[], collections: Collection[], target: Target, hidePrivate = true): string {
  if (!notes.length) return "";
  const clean = notes.map(n => hidePrivate ? { ...n, title: redactPrivate(n.title), text: redactPrivate(n.text) } : { ...n, title: revealPrivate(n.title), text: revealPrivate(n.text) });
  const hidden = hidePrivate && notes.some(n => countPrivate(n.title) + countPrivate(n.text) > 0);
  const footer = hidden && (target === "chat" || target === "project") ? "\n\n" + placeholderNote : "";
  if (target === "chat") return contextText(clean, collections) + footer;
  const groups = sections.map(([type, heading]) => [heading, clean.filter(n => n.type === type)] as const).filter(([, items]) => items.length);
  if (target === "chatgpt") return groups.map(([heading, items]) => heading + ":\n" + items.map(n => "- " + n.title + ": " + n.text.replace(/\s*\n\s*/g, " ")).join("\n")).join("\n\n");
  const [h1, h2] = target === "project" ? ["# ", "## "] : ["## ", "### "];
  const body = groups.map(([heading, items]) => h1 + heading + "\n\n" + items.map(n => h2 + n.title + "\n" + n.text).join("\n\n")).join("\n\n");
  if (target === "project") return body + footer;
  return "# " + targetInfo[target].file + "\n\nContext and preferences exported from Locked Notes. Edit the notes there and export again to update this file.\n\n" + body + "\n";
}
