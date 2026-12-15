import { useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckCheck, ChevronDown, ClipboardList, Copy, Info, Download, Eye, EyeOff, History, Layers3, LockKeyhole, LogOut, MessageSquareText, Package, PenLine, Plus, SlidersHorizontal, Trash2, Upload } from "lucide-react";
import { blank, colors, handoffLimit, countPrivate, hideValues, privateValues, formatMarked, unmark, hideRevealedEdit, placeholderNote, typeLabels, privateSpanAt, rebaseEdit, previewEditLimit, templates, templatesFor, formatContext, handoffPrompt, handoffTitle, icons, mergeSelection, targetInfo, targets, types, type Action, type Fields, type Note, type Target, type Vault } from "./lib/vault";
import { Avatar, copyText, downloadText, Modal, Tile, noteIcons } from "./ui";
import type { Activity } from "./lib/storage";
import { mcpServerUrl } from "./lib/firebase";
import { analyticsAvailable, setConsent, useConsent } from "./lib/analytics";
export type Mutate = (action: Action) => Promise<boolean>;
/** Shown in a dialog's footer when closing would lose unsaved changes. */
function DiscardBar({ className = "modal-foot", message = "Discard your changes?", onKeep, onDiscard }: { className?: string; message?: string; onKeep: () => void; onDiscard: () => void }) {
  return <div className={className + " discard-foot"} role="alert"><span>{message}</span><button className="button ghost" type="button" autoFocus onClick={onKeep}>Keep editing</button><button className="button danger" type="button" onClick={onDiscard}>Discard</button></div>;
}

export function Editor({ note, vault, initialCollection, scope, template, mutate, onClose, busy, guest, notify }: { note?: Note; vault: Vault; initialCollection: string; scope?: string; template?: string; mutate: Mutate; onClose: () => void; busy: boolean; guest: boolean; notify: (msg: string) => void }) {
  const start = templates.find(t => t.key === template);
  const [title, setTitle] = useState(note?.title || start?.fields.title || "");
  const [text, setText] = useState(note?.text || start?.fields.text || "");
  const [type, setType] = useState<Note["type"]>(note?.type || start?.fields.type || "Preference");
  const [collectionId, setCollection] = useState(note?.collectionId || (start && !scope && vault.collections.some(c => c.id === start.collectionId) ? start.collectionId : initialCollection));
  const [color, setColor] = useState<Note["color"]>(note?.color || start?.fields.color || "violet");
  const [deleting, setDeleting] = useState(false);
  const [localError, setLocalError] = useState("");
  const [chosenIcon, setChosenIcon] = useState<Note["icon"] | undefined>(note?.icon || start?.fields.icon);
  const [discarding, setDiscarding] = useState(false);
  // What the form started from (or the template last applied); anything different counts as unsaved.
  const [base, setBase] = useState({ title, text, type, collectionId, color, chosenIcon });
  const dirty = title !== base.title || text !== base.text || type !== base.type || collectionId !== base.collectionId || color !== base.color || chosenIcon !== base.chosenIcon;
  const typed = title !== base.title || text !== base.text;
  function requestClose() {
    if (busy) return;
    if (discarding) setDiscarding(false);
    else if (deleting) setDeleting(false);
    else if (dirty) setDiscarding(true);
    else onClose();
  }
  const blanks = text.split(blank).length - 1;
  function applyTemplate(key: string) {
    const t = templates.find(item => item.key === key);
    if (!t) return;
    // Inside a collection the note stays there; on Overview it goes to the template's own collection.
    const nextCollection = !scope && vault.collections.some(c => c.id === t.collectionId) ? t.collectionId : collectionId;
    setTitle(t.fields.title); setText(t.fields.text); setType(t.fields.type); setColor(t.fields.color); setChosenIcon(t.fields.icon); setCollection(nextCollection);
    setBase({ title: t.fields.title, text: t.fields.text, type: t.fields.type, collectionId: nextCollection, color: t.fields.color, chosenIcon: t.fields.icon });
    setLocalError("");
    requestAnimationFrame(() => { const el = textRef.current; if (!el) return; const at = t.fields.text.indexOf(blank); el.focus(); el.setSelectionRange(at, at + blank.length); });
  }
  const textRef = useRef<HTMLTextAreaElement>(null);
  const privateCount = countPrivate(text);
  const [cursor, setCursor] = useState<[number, number]>([0, 0]);
  const span = privateSpanAt(text, cursor[0], cursor[1]);
  const trackCursor = (e: React.SyntheticEvent<HTMLTextAreaElement>) => setCursor([e.currentTarget.selectionStart, e.currentTarget.selectionEnd]);
  function unmarkPrivate() {
    const el = textRef.current;
    if (!el || !span) return;
    setText(text.slice(0, span.start) + span.value + text.slice(span.end)); setLocalError("");
    setCursor([span.start, span.start + span.value.length]);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(span.start, span.start + span.value.length); });
  }
  function markPrivate() {
    const el = textRef.current;
    if (!el) return;
    const start = el.selectionStart, end = el.selectionEnd;
    const chosen = text.slice(start, end);
    if (!chosen.trim()) { setLocalError("Select the words to keep private, then choose Mark as private."); return; }
    if (/[[\]]/.test(chosen)) { setLocalError("A private detail can't contain square brackets."); return; }
    setText(text.slice(0, start) + "[[" + chosen + "]]" + text.slice(end)); setLocalError("");
    setCursor([start, end + 4]);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start, end + 4); });
  }
  const icon = chosenIcon || ({ Preference: "pen", Context: "layers", Instruction: "list", Session: "history" } as const)[type];
  // The note's revision when the editor opened; saving over a newer revision (e.g. from another tab) would lose it.
  const [openedAt] = useState(note?.updatedAt);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (note && note.updatedAt !== openedAt) { setLocalError("This note changed since you opened it. Copy any unsaved text, close the editor, and reopen the note before saving."); return; }
    if (!title.trim() || !text.trim()) { setLocalError("Enter a title and some note content."); return; }
    const fields: Fields = { title: title.trim(), text: text.trim(), type, collectionId, color, icon };
    const trims = fields.type === "Session" && note?.type !== "Session" && vault.notes.filter(n => n.type === "Session").length >= handoffLimit;
    if (await mutate(note ? { kind: "edit", id: note.id, fields } : { kind: "create", fields })) { notify((guest ? "Note saved in this tab. Sign in to keep it." : "Note saved to your vault.") + (trims ? " Your oldest handoff was removed (the latest " + handoffLimit + " are kept)." : "")); onClose(); }
  }
  return <Modal title={note ? "Edit note" : "New note"} description="Save a detail you want your AI to remember." onClose={requestClose}
    headerAction={note && !deleting && <button type="button" className="button delete-context" disabled={busy} onClick={() => { setDiscarding(false); setDeleting(true); }}><Trash2 size={15}/>Delete note</button>}>
    {deleting && note && <div className="confirm-bar" role="alert"><span>Delete “{note.title}”?</span><span className="foot-actions"><button className="button ghost" disabled={busy} onClick={() => setDeleting(false)} autoFocus>Keep note</button><button className="button danger" disabled={busy} onClick={async () => { if (await mutate({ kind: "remove", id: note.id })) { notify("Note deleted."); onClose(); } }}><Trash2 size={16}/>Delete</button></span></div>}
    <form onSubmit={save}><div className="form-body">
      {!note && !typed && <div className="template-row"><span>Start from a template</span><div>{templatesFor(scope, vault.collections).map(t => <button type="button" key={t.key} className="template-chip" onClick={() => applyTemplate(t.key)}>{t.label}</button>)}</div></div>}
      <label>Title<input required autoFocus maxLength={100} value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. How I like code reviews"/></label>
      <div className="form-row"><label>Note type<span className="select-wrap"><select value={type} onChange={e => setType(e.target.value as Note["type"])}>{types.map(t => <option key={t} value={t}>{typeLabels[t]}</option>)}</select><ChevronDown size={15}/></span></label>
      {type !== "Session" && <label>Collection<span className="select-wrap"><select value={collectionId} onChange={e => setCollection(e.target.value)}>{vault.collections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select><ChevronDown size={15}/></span></label>}</div>
      <label>Note content<textarea ref={textRef} required maxLength={16000} rows={6} value={text} onChange={e => { setText(e.target.value); trackCursor(e); }} onSelect={trackCursor} placeholder="Write the context, preference, or instruction to reuse…"/>
        <span className="text-tools">{span ? <button type="button" className="text-link" onMouseDown={e => e.preventDefault()} onClick={unmarkPrivate}><Eye size={13}/>Remove private</button>
          : <button type="button" className="text-link" onMouseDown={e => e.preventDefault()} onClick={markPrivate}><EyeOff size={13}/>Mark as private</button>}<small className="field-count">{blanks > 0 && blanks + (blanks === 1 ? " blank" : " blanks") + " to fill · "}{privateCount > 0 && privateCount + " private · "}{text.length.toLocaleString()} / 16,000 characters</small></span></label>
      {privateCount > 0 && <p className="form-tip"><EyeOff size={14}/>Private details are written as [[Acme Corp]] and copied as [PRIVATE]. Add a label, as in [[CLIENT: Acme Corp]], to copy it as [CLIENT].</p>}
      <details className="appearance"><summary><Tile icon={icon} color={color} small/><span>Appearance</span><small>Color and icon</small><ChevronDown size={15}/></summary>
        <div className="appearance-body">
          <fieldset><legend>Note color</legend><div className="swatches">{colors.map(c => <button key={c} type="button" aria-label={c} aria-pressed={color === c} className={"swatch " + c} onClick={() => setColor(c)}>{color === c && <Check size={15}/>}</button>)}</div></fieldset>
          <fieldset><legend>Note icon</legend><div className="icon-options">{icons.map(key => { const Icon = noteIcons[key]; return <button type="button" key={key} className="icon-choice" aria-label={key + " icon"} aria-pressed={icon === key} onClick={() => setChosenIcon(key)}><Icon size={17}/></button>; })}</div></fieldset>
        </div>
      </details>
      {localError && <p role="alert">{localError}</p>}
      {guest && <p className="form-tip"><LockKeyhole size={14}/>As a guest, your notes stay in this tab until you close it. Sign in to keep them.</p>}
    </div>{discarding ? <DiscardBar onKeep={() => setDiscarding(false)} onDiscard={onClose}/>
      : <div className="modal-foot"><button className="button ghost" type="button" onClick={requestClose}>Cancel</button><button className="button primary" disabled={busy}>{busy ? "Saving…" : "Save note"}</button></div>}</form>
  </Modal>;
}
/** New collection, or edit one: rename, recolor, or delete it (its notes move to another collection or are deleted). */
export function CollectionDialog({ collection, vault, mutate, onClose, onDeleted, busy, notify }: { collection?: Vault["collections"][number]; vault: Vault; mutate: Mutate; onClose: () => void; onDeleted: () => void; busy: boolean; notify: (msg: string) => void }) {
  const [name, setName] = useState(collection?.name ?? "");
  const [color, setColor] = useState<Note["color"]>(collection?.color ?? "violet");
  const [deleting, setDeleting] = useState(false);
  const others = vault.collections.filter(c => c.id !== collection?.id);
  const count = collection ? vault.notes.filter(n => n.collectionId === collection.id && n.type !== "Session").length : 0;
  const [keepNotes, setKeepNotes] = useState(true);
  const [moveTo, setMoveTo] = useState(others[0]?.id ?? "");
  const unchanged = !!collection && name.trim() === collection.name && color === collection.color;
  async function save() {
    if (!name.trim()) return;
    if (!collection) { if (await mutate({ kind: "collection", name: name.trim(), color })) { notify("Collection created."); onClose(); } return; }
    if (unchanged) { onClose(); return; }
    if (await mutate({ kind: "edit-collection", id: collection.id, name: name.trim(), color })) { notify("Collection updated."); onClose(); }
  }
  async function remove() {
    if (!collection) return;
    const move = count > 0 && keepNotes;
    if (await mutate({ kind: "remove-collection", id: collection.id, ...(move && { moveTo }) })) {
      const target = others.find(c => c.id === moveTo)?.name;
      notify(count === 0 ? "Collection deleted." : move ? "Collection deleted. Its notes moved to " + target + "." : "Collection and its " + (count === 1 ? "note" : count + " notes") + " deleted.");
      onDeleted();
    }
  }
  const lastOne = !!collection && others.length === 0;
  return <Modal title={collection ? "Edit collection" : "New collection"} description={collection ? "Rename it or change its color. Its notes and saved contexts stay linked." : "Group notes for a project, topic, or recurring chat."}
    onClose={() => { if (deleting) setDeleting(false); else onClose(); }}
    headerAction={collection && !deleting && <button type="button" className="button delete-context" disabled={busy || lastOne} title={lastOne ? "Your vault needs at least one collection." : undefined} onClick={() => setDeleting(true)}><Trash2 size={15}/>Delete collection</button>}>
    {deleting && collection && <div className="confirm-bar collection-delete" role="alert">
      <span>Delete “{collection.name}”?{count > 0 && " It has " + (count === 1 ? "1 note." : count + " notes.")}</span>
      {count > 0 && <div className="collection-choice">
        <label><input type="radio" name="notes-choice" checked={keepNotes} onChange={() => setKeepNotes(true)}/>Move the notes to
          <span className="select-wrap"><select aria-label="Move notes to" value={moveTo} onChange={e => { setMoveTo(e.target.value); setKeepNotes(true); }}>{others.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select><ChevronDown size={14}/></span></label>
        <label><input type="radio" name="notes-choice" checked={!keepNotes} onChange={() => setKeepNotes(false)}/>Delete the notes too</label>
        {!keepNotes && <small>Saved contexts lose these notes, and a context left with no notes is removed.</small>}
      </div>}
      <span className="foot-actions"><button className="button ghost" disabled={busy} onClick={() => setDeleting(false)} autoFocus>Keep it</button><button className="button danger" disabled={busy} onClick={remove}><Trash2 size={16}/>{count > 0 && !keepNotes ? "Delete collection and notes" : "Delete collection"}</button></span>
    </div>}
    <form onSubmit={e => { e.preventDefault(); void save(); }}><div className="form-body">
    <label>Collection name<input required maxLength={45} autoFocus placeholder="e.g. Backend interview prep" value={name} onChange={e => setName(e.target.value)}/></label>
    <fieldset><legend>Collection color</legend><div className="swatches">{colors.map(c => <button key={c} aria-label={c} type="button" aria-pressed={color === c} className={"swatch " + c} onClick={() => setColor(c)}>{color === c && <Check size={15}/>}</button>)}</div></fieldset>
    {lastOne && <p className="form-tip"><LockKeyhole size={16}/>This is your only collection, so it can't be deleted. Create another one first.</p>}</div>
    <div className="modal-foot"><button type="button" className="button ghost" onClick={onClose}>Cancel</button><button className="button primary" disabled={!name.trim() || busy || deleting}>{collection ? "Save" : "Create collection"}</button></div></form>
  </Modal>;
}

export function Builder({ vault, initialCollection, initialIds, initialBundle, mutate, busy, guest, notify, onClose }: { guest: boolean; vault: Vault; initialCollection?: string; initialIds?: string[]; initialBundle?: string; mutate: Mutate; busy: boolean; notify: (msg: string) => void; onClose: () => void }) {
  const bundles = vault.bundles ?? [];
  const startBundle = bundles.find(b => b.id === initialBundle);
  const [collection, setCollection] = useState(initialIds?.length || startBundle ? "all" : initialCollection || "all");
  const [ids, setIds] = useState<string[]>(initialIds ?? startBundle?.noteIds ?? []);
  const [bundleId, setBundleId] = useState(startBundle?.id ?? "");
  const [bundleName, setBundleName] = useState(startBundle?.name ?? "");
  const [pendingName, setPendingName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [target, setTarget] = useState<Target>(startBundle?.target ?? "chat");
  const [discarding, setDiscarding] = useState(false);
  const [startIds] = useState(ids);
  // Quick note: write a note without leaving the builder; it is ticked once saved.
  const noNotes = vault.notes.length === 0;
  const [adding, setAdding] = useState(noNotes);
  const [draft, setDraft] = useState<{ title: string; text: string; type: Note["type"]; color?: Note["color"]; icon?: Note["icon"] }>({ title: "", text: "", type: "Preference" });
  const [draftError, setDraftError] = useState("");
  const [knownIds, setKnownIds] = useState<{ ids: string[]; title: string; text: string } | null>(null);
  // The pencil on a note opens the full note editor on top of the builder.
  const [noteEditId, setNoteEditId] = useState<string | null>(null);
  const noteToEdit = vault.notes.find(n => n.id === noteEditId);
  // Unsaved quick-form text: anything typed in a new note, or changes to the note being edited.
  const draftTyped = !!(draft.title.trim() || draft.text.trim());
  const emptyDraft = { title: "", text: "", type: "Preference" as Note["type"] };
  function closeForm() { setAdding(false); setDraft(emptyDraft); setDraftError(""); }
  const draftCollection = collection !== "all" ? collection : initialCollection && vault.collections.some(c => c.id === initialCollection) ? initialCollection : vault.collections[0].id;
  const [hidePrivate, setHidePrivate] = useState(true);
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const bundle = bundles.find(b => b.id === bundleId);
  const notes = vault.notes.filter(n => collection === "all" || (collection === "handoffs" ? n.type === "Session" : n.type !== "Session" && n.collectionId === collection));
  // In the order they were ticked, so a newly ticked note goes at the end of the preview.
  const selected = ids.map(id => vault.notes.find(n => n.id === id)).filter((n): n is Note => !!n);
  const starredIds = vault.notes.filter(n => n.starred).map(n => n.id);
  const content = formatContext(selected, vault.collections, target, hidePrivate);
  const info = targetInfo[target];
  // Preview edits: saved with a named context (autosave), otherwise kept only until copied, downloaded or saved as a context.
  const [edited, setEdited] = useState<string | null>(startBundle?.edit?.text ?? null);
  const [editedFrom, setEditedFrom] = useState(startBundle?.edit?.base ?? "");
  // Whether the edit was made with private details shown (its base then contains the real values).
  const [editedRevealed, setEditedRevealed] = useState(startBundle?.edit?.revealed ?? false);
  const [editUsed, setEditUsed] = useState(false);
  // When the notes change after an edit, carry the edit over to the new text; ask only if it can't be placed.
  // With Hide ticked, hidden values are hidden in edits too (e.g. edits made while they were shown).
  const secrets = useMemo(() => selected.flatMap(n => [...privateValues(n.title), ...privateValues(n.text)]), [ids, vault.notes]); // selected is derived from these
  // An edit made while private details were shown can still contain values from notes that were deselected since.
  const allSecrets = useMemo(() => vault.notes.flatMap(n => [...privateValues(n.title), ...privateValues(n.text)]), [vault.notes]);
  // The preview text: generated, or the edit carried over to the current notes, with private details hidden when Hide is ticked.
  const view = useMemo(() => {
    if (edited === null) return { text: content, stale: false };
    if (editedRevealed && hidePrivate && allSecrets.length) {
      // Edited while private details were shown: compare with the marked revealed text so replaced values get hidden too.
      const marked = formatMarked(selected, vault.collections, target);
      const revealedNow = unmark(marked);
      const rev = editedFrom === revealedNow ? edited : rebaseEdit(editedFrom, edited, revealedNow);
      let text = rev === null ? hideValues(edited, allSecrets) : hideRevealedEdit(marked, rev, allSecrets);
      if (content.endsWith(placeholderNote) && !text.includes(placeholderNote)) text += "\n\n" + placeholderNote;
      return { text, stale: rev === null };
    }
    const r = editedFrom === content ? edited : rebaseEdit(editedFrom, edited, content);
    const base = r ?? edited;
    return { text: hidePrivate && secrets.length ? hideValues(base, secrets) : base, stale: r === null };
  }, [edited, editedFrom, editedRevealed, hidePrivate, content, secrets, allSecrets, target, ids, vault]); // selected is derived from ids and vault
  const shown = view.text, stale = view.stale;
  const previewUnsaved = edited !== null && !editUsed && !bundleName.trim();
  const editTooLong = edited !== null && (edited.length > previewEditLimit || editedFrom.length > previewEditLimit);
  const over = info.limit ? shown.length - info.limit : 0;
  const privateCount = selected.reduce((sum, n) => sum + countPrivate(n.title) + countPrivate(n.text), 0);
  const unchanged = !!bundle && bundle.name === bundleName.trim() && bundle.noteIds.length === ids.length && bundle.noteIds.every((id, i) => ids[i] === id) && (bundle.target ?? "chat") === target
    && (bundle.edit?.text ?? null) === edited && (edited === null || (bundle.edit?.base === editedFrom && (bundle.edit?.revealed ?? false) === editedRevealed));
  // Select a newly saved bundle once the vault containing it arrives.
  useEffect(() => {
    if (!pendingName) return;
    const saved = bundles.find(b => b.name.toLowerCase() === pendingName.toLowerCase());
    if (saved) { setBundleId(saved.id); setPendingName(""); }
  }, [bundles, pendingName]);
  const reset = () => { setCopied(false); setManual(false); };
  // Tick the quick note once the vault containing it arrives.
  useEffect(() => {
    if (!knownIds) return;
    // Match the saved title and text too, in case a note from another tab arrived in the same update.
    const added = vault.notes.find(n => !knownIds.ids.includes(n.id) && n.title === knownIds.title && n.text === knownIds.text);
    if (added) { setIds(prev => [...prev, added.id]); setKnownIds(null); reset(); }
  }, [vault.notes, knownIds]);
  async function addNote(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.title.trim() || !draft.text.trim()) { setDraftError("Enter a title and some note content."); return; }
    const type = draft.type;
    const fields: Fields = { title: draft.title.trim(), text: draft.text.trim(), type, collectionId: draftCollection,
      color: draft.color || ({ Preference: "violet", Context: "mint", Instruction: "blue", Session: "blue" } as const)[type],
      icon: draft.icon || ({ Preference: "pen", Context: "layers", Instruction: "list", Session: "history" } as const)[type] };
    const before = vault.notes.map(n => n.id);
    if (await mutate({ kind: "create", fields })) { setKnownIds({ ids: before, title: fields.title, text: fields.text }); closeForm(); notify("Note added and selected."); }
  }
  // Drop notes deleted elsewhere (e.g. from the note editor) so the selection and saved context stay valid.
  useEffect(() => {
    setIds(prev => { const next = prev.filter(id => vault.notes.some(n => n.id === id)); return next.length === prev.length ? prev : next; });
  }, [vault.notes]);
  const toggle = (id: string) => { setIds(prev => prev.includes(id) ? prev.filter(s => s !== id) : [...prev, id]); reset(); };
  const name = bundleName.trim();
  // A named context saves itself; an unnamed selection is a scratch pad and asks before it is thrown away.
  const nameTaken = !pendingName && bundles.some(b => b.id !== bundle?.id && b.name.toLowerCase() === name.toLowerCase());
  const canSave = !!name && ids.length > 0 && !nameTaken && !editTooLong && !unchanged && !pendingName;
  const hasChanges = draftTyped || previewUnsaved || (bundle ? !unchanged : name ? true : !copied && (ids.length !== startIds.length || ids.some(id => !startIds.includes(id))));
  const [closing, setClosing] = useState(false);
  const [saveAsName, setSaveAsName] = useState("");
  const saveAsTaken = bundles.some(b => b.name.toLowerCase() === saveAsName.trim().toLowerCase());
  // The inputs of the last failed save; autosave waits for a change instead of retrying the same failure.
  const saveKey = JSON.stringify([name, ids, target, bundle?.id ?? "", edited, editedFrom, editedRevealed]);
  const [failedKey, setFailedKey] = useState("");
  const saveFailed = canSave && failedKey === saveKey;
  const status = !name ? (bundle ? "Enter a name to save changes" : "") : !ids.length ? "Select at least one note to save" : nameTaken ? "You already have a context with that name" : editTooLong ? "The edited preview is too long to save" : saveFailed && !busy ? "Not saved" : busy || canSave || pendingName ? "Saving…" : "Saved";
  async function saveBundle() {
    if (!canSave) return true;
    const edit = edited === null ? null : { text: edited, base: editedFrom, ...(editedRevealed && { revealed: true }) };
    if (bundle) return mutate({ kind: "bundle", id: bundle.id, name, noteIds: ids, target, edit });
    const ok = await mutate({ kind: "bundle", name, noteIds: ids, target, ...(edit && { edit }) });
    if (ok) { setPendingName(name); notify("Context saved. Find it under Saved contexts in the sidebar."); }
    return ok;
  }
  // Save about a second after the last change. Paused while the note editor is open, so its errors aren't mixed with the editor's.
  useEffect(() => {
    if (!canSave || busy || closing || saveFailed || noteEditId) return;
    const key = saveKey;
    const timer = setTimeout(() => { void saveBundle().then(ok => { if (!ok) setFailedKey(key); }); }, 900);
    return () => clearTimeout(timer);
  }, [canSave, busy, closing, saveFailed, saveKey, noteEditId]);
  // Closing a named context: finish saving first, then close. If what is left can't be saved, ask before discarding it.
  useEffect(() => {
    if (!closing || busy || pendingName) return;
    if (!canSave) { if (hasChanges) { setClosing(false); setDiscarding(true); } else onClose(); return; }
    const key = saveKey;
    void saveBundle().then(ok => { if (!ok) { setFailedKey(key); setClosing(false); } });
  }, [closing, busy, pendingName, canSave]);
  function requestClose() {
    if (confirmDelete) setConfirmDelete(false);
    else if (discarding) setDiscarding(false);
    else if (draftTyped || previewUnsaved) setDiscarding(true);
    else if ((canSave && !saveFailed) || busy || pendingName) setClosing(true);
    else if (hasChanges) setDiscarding(true);
    else onClose();
  }
  async function removeBundle() {
    if (bundle && await mutate({ kind: "remove-bundle", id: bundle.id })) { notify("Saved context deleted. Its notes are kept."); onClose(); }
  }
  async function copy() { const ok = await copyText(shown); setCopied(ok); setManual(!ok); if (ok) setEditUsed(true); }
  return <Modal title={bundle ? bundle.name : "Context builder"} description={bundle ? "Saved context. Changes save automatically." : "Choose what your AI should know, and where it's going. Name it to save it."} onClose={requestClose} wide
    headerAction={bundle && !confirmDelete && <button type="button" className="button delete-context" disabled={busy} onClick={() => setConfirmDelete(true)}><Trash2 size={15}/>Delete context</button>}>
    {confirmDelete && bundle && <div className="confirm-bar" role="alert"><span>Delete “{bundle.name}”? Its notes are kept.</span><span className="foot-actions"><button className="button ghost" disabled={busy} onClick={() => setConfirmDelete(false)} autoFocus>Keep it</button><button className="button danger" disabled={busy} onClick={removeBundle}><Trash2 size={16}/>Delete</button></span></div>}
    <div className="builder-layout"><section>
    <div className="context-name"><input aria-label="Context name" placeholder="Context name, e.g. Job applications" maxLength={45} value={bundleName} onChange={e => setBundleName(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void saveBundle(); } }}/>{status && <small className={"save-status" + (status === "Saved" ? " saved" : status === "Saving…" ? "" : " warn")} role="status">{status === "Saved" && <Check size={13}/>}{status}</small>}</div>
    <label className="select-wrap builder-select"><select aria-label="Filter notes by collection" value={collection} onChange={e => setCollection(e.target.value)}><option value="all">All collections</option>{vault.collections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="handoffs">Handoffs</option></select><ChevronDown size={15}/></label>
    <div className="pick-actions"><button type="button" className="text-link" disabled={!notes.length} onClick={() => { setIds(prev => mergeSelection(prev, notes.map(n => n.id), true)); reset(); }}>Select visible</button><button type="button" className="text-link" disabled={!starredIds.length || starredIds.every(id => ids.includes(id))} onClick={() => { setIds(prev => mergeSelection(prev, starredIds, true)); reset(); }}>Select starred</button><button type="button" className="text-link" disabled={!ids.length} onClick={() => { setIds([]); reset(); }}>Clear all</button></div>
    {noNotes && !knownIds && <p className="quick-intro">Context is built from your notes. Add your first one.</p>}
    {adding ? <form className="quick-note" onSubmit={addNote}>
      {!draftTyped && <div className="quick-chips">{templatesFor(collection !== "all" ? collection : undefined, vault.collections).map(t => <button type="button" key={t.key} className="template-chip" onClick={() => { setDraft({ title: t.fields.title, text: t.fields.text, type: t.fields.type, color: t.fields.color, icon: t.fields.icon }); setDraftError(""); }}>{t.label}</button>)}</div>}
      <input aria-label="Note title" placeholder="Note title" maxLength={100} autoFocus={!noNotes} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })}/>
      <textarea aria-label="Note content" placeholder="Write the context, preference, or instruction to reuse…" maxLength={16000} rows={4} value={draft.text} onChange={e => setDraft({ ...draft, text: e.target.value })}/>
      {draftError && <p role="alert" className="quick-error">{draftError}</p>}
      <div className="quick-note-foot"><label className="select-wrap"><select aria-label="Note type" value={draft.type} onChange={e => setDraft({ ...draft, type: e.target.value as Note["type"] })}>{types.map(t => <option key={t} value={t}>{typeLabels[t]}</option>)}</select><ChevronDown size={15}/></label>
        <small>{"Saves to " + vault.collections.find(c => c.id === draftCollection)?.name}</small>
        {!noNotes && <button type="button" className="button ghost" onClick={closeForm}>Cancel</button>}<button className="button primary" disabled={busy}>Add note</button></div>
    </form> : <button type="button" className="text-link add-note" disabled={busy} onClick={() => setAdding(true)}><Plus size={14}/>Add a note</button>}
    {!noNotes && <div className="pick-list">{notes.map(n => <label key={n.id} className={"pick-row" + (ids.includes(n.id) ? " picked" : "")}><input type="checkbox" checked={ids.includes(n.id)} onChange={() => toggle(n.id)}/><Tile icon={n.icon} color={n.color} small/><span>{n.title}</span><button type="button" className="icon pick-edit" disabled={busy} aria-label={"Edit " + n.title} title="Edit note" onClick={e => { e.preventDefault(); setNoteEditId(n.id); }}><PenLine size={15}/></button></label>)}{!notes.length && <p className="muted">This collection is empty.</p>}</div>}
    </section>
    <section className="preview"><div className="preview-head"><h3><ClipboardList size={17}/>Preview</h3><label className="select-wrap"><select aria-label="Destination" value={target} onChange={e => { setTarget(e.target.value as Target); reset(); }}>{targets.map(t => <option key={t} value={t}>{targetInfo[t].label}</option>)}</select><ChevronDown size={15}/></label></div>
    {privateCount > 0 ? <label className="private-toggle"><input type="checkbox" checked={hidePrivate} onChange={e => { setHidePrivate(e.target.checked); reset(); }}/><EyeOff size={14}/>Hide {privateCount} private {privateCount === 1 ? "detail" : "details"}</label>
      : <p className="private-hint"><EyeOff size={13}/>Tip: wrap details in [[ ]] in a note to hide them here.</p>}
    {edited !== null && <div className={"preview-edited" + (stale ? " stale" : "")} role="status">{stale ? <><span>Your notes changed and your edits couldn't be carried over.</span><button type="button" className="text-link" onClick={() => { setEdited(null); reset(); }}>Update preview</button></> : <><span>Edited</span><button type="button" className="text-link" onClick={() => { setEdited(null); reset(); }}>Reset</button></>}</div>}
    {content || edited !== null ? <textarea aria-label="Context preview" value={shown} onChange={e => { if (!stale) { setEditedFrom(content); setEditedRevealed(!hidePrivate); } setEdited(e.target.value); setEditUsed(false); reset(); }} onFocus={e => manual && e.target.select()}/> : <div className="preview-empty"><Layers3 size={27}/><p>{noNotes ? "Add a note to see your context here." : "Select notes or a saved context to preview it."}</p></div>}</section></div>
    {discarding && !draftTyped && !bundle && !name && ids.length > 0 ? <form className="builder-foot discard-foot save-as" role="alert" onSubmit={e => { e.preventDefault(); if (!saveAsName.trim() || saveAsTaken) return; setBundleName(saveAsName.trim()); setDiscarding(false); setClosing(true); }}>
      <span>Save this as a context?</span><input aria-label="Context name" placeholder="Name it, e.g. Job applications" maxLength={45} autoFocus value={saveAsName} onChange={e => setSaveAsName(e.target.value)}/>{saveAsTaken && <small>That name is already used</small>}
      <span className="foot-actions"><button className="button ghost" type="button" onClick={() => setDiscarding(false)}>Keep editing</button><button className="button ghost" type="button" onClick={onClose}>Discard</button><button className="button primary" disabled={busy || !saveAsName.trim() || saveAsTaken}>Save</button></span></form>
    : discarding ? <DiscardBar className="builder-foot" message={draftTyped ? "Discard the note you're writing?" : previewUnsaved ? "Discard your edits to the preview?" : bundle ? "These changes can't be saved. Discard them?" : "Discard this selection?"} onKeep={() => setDiscarding(false)} onDiscard={() => { if ((draftTyped || previewUnsaved) && (canSave || busy || pendingName)) { closeForm(); if (previewUnsaved) setEdited(null); setDiscarding(false); setClosing(true); } else onClose(); }}/> : <div className="builder-foot"><span className={over > 0 ? "over-limit" : ""}>{manual ? "Select and copy the preview above." : over > 0 ? over.toLocaleString() + " characters over the " + info.limit!.toLocaleString() + "-character limit. " + (edited !== null ? "Shorten the preview or remove notes." : "Remove or shorten notes.")
      : selected.length + (selected.length === 1 ? " note" : " notes") + " · " + shown.length.toLocaleString() + (info.limit ? " / " + info.limit.toLocaleString() : "") + " characters"}</span>
    <span className="foot-actions">
      {info.file && <button className="button secondary" disabled={!shown.trim()} onClick={() => { downloadText(info.file!, shown, "text/markdown"); setEditUsed(true); notify(info.file + " downloaded."); }}><Download size={16}/>Download</button>}<button className="button primary" disabled={!shown.trim()} onClick={copy}>{copied ? <CheckCheck size={17}/> : <Copy size={16}/>} {copied ? "Copied" : "Copy"}</button></span></div>}
    <div className="handoff"><span>{info.hint}</span>{target === "chat" && copied && <><a href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">ChatGPT</a><a href="https://claude.ai/new" target="_blank" rel="noopener noreferrer">Claude</a></>}{target === "project" && <a href="https://claude.ai/projects" target="_blank" rel="noopener noreferrer">Claude Projects</a>}</div>
    {noteToEdit && <Editor key={noteToEdit.id} note={noteToEdit} vault={vault} initialCollection={noteToEdit.collectionId} mutate={mutate} busy={busy} guest={guest} notify={notify} onClose={() => setNoteEditId(null)}/>}
  </Modal>;
}
export function Handoff({ vault, mutate, onClose, onSaved, busy, guest, notify }: { vault: Vault; mutate: Mutate; onClose: () => void; onSaved: () => void; busy: boolean; guest: boolean; notify: (msg: string) => void }) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const [localError, setLocalError] = useState("");
  const [discarding, setDiscarding] = useState(false);
  // Closing saves the handoff once a summary is pasted; "Don't save" is the only way to throw it away.
  function requestClose() {
    if (busy) return;
    if (discarding) setDiscarding(false);
    else if (text.trim()) void save();
    else onClose();
  }
  async function save() {
    if (!text.trim()) { onClose(); return; }
    // Handoffs aren't shown in a collection; one is still stored with each note.
    const fields: Fields = { title: title.trim() || handoffTitle(text), text: text.trim(), type: "Session", collectionId: vault.collections[0].id, color: "blue", icon: "history" };
    const trims = vault.notes.filter(n => n.type === "Session").length >= handoffLimit;
    if (await mutate({ kind: "create", fields })) { notify((guest ? "Handoff saved in this tab. Sign in to keep it." : "Handoff saved. Find it under Handoffs.") + (trims ? " Your oldest handoff was removed (the latest " + handoffLimit + " are kept)." : "")); onSaved(); }
  }
  return <Modal title="Chat handoff" description="Your chat in Claude, ChatGPT or another AI app is getting too long? Save where it left off, then pick it up in a fresh chat." onClose={requestClose}>
    <form onSubmit={e => { e.preventDefault(); void save(); }}><div className="form-body">
      <section className="handoff-step"><h3><span className="step-num">1</span>Ask your current chat for a summary</h3>
        <p>Copy this prompt and send it in the chat you want to continue.</p>
        <textarea aria-label="Summary prompt" readOnly rows={3} value={handoffPrompt} onFocus={e => e.target.select()}/>
        <button type="button" className="button secondary" onClick={async () => { const ok = await copyText(handoffPrompt); setCopied(ok); if (!ok) setLocalError("Copy failed. Select the prompt text and copy it manually."); }}>{copied ? <CheckCheck size={16}/> : <Copy size={16}/>}{copied ? "Prompt copied" : "Copy prompt"}</button>
      </section>
      <section className="handoff-step"><h3><span className="step-num">2</span>Paste the summary here</h3>
        <label>Summary<textarea maxLength={16000} rows={7} value={text} onChange={e => setText(e.target.value)} placeholder="Goal, Decisions made, Current state, Open questions, Next steps…"/><small className="field-count">{text.length.toLocaleString()} / 16,000 characters</small></label>
        <label>Title<input maxLength={100} value={title} onChange={e => setTitle(e.target.value)} placeholder={text.trim() ? handoffTitle(text) : "Taken from the summary's Goal, or the date and time"}/><small className="field-count">Leave it empty to use the summary's Goal, or describe the chat so you can find the right handoff later.</small></label>
      </section>
      {localError && <p role="alert">{localError}</p>}
      <p className="form-tip"><History size={14}/>Your handoff saves when you close this window. Find it under Handoffs and select Build context on it to start a new chat.</p>
      <p className="form-tip"><Info size={14}/>Your {handoffLimit} latest handoffs are kept; saving more removes the oldest. To keep one permanently, open it and change its note type.</p>
    </div>{discarding ? <DiscardBar message="Discard this handoff?" onKeep={() => setDiscarding(false)} onDiscard={onClose}/>
      : <div className="modal-foot">{text.trim() && <button className="text-link foot-left" type="button" disabled={busy} onClick={() => setDiscarding(true)}>Don't save</button>}<button className="button primary" disabled={busy}>{busy ? "Saving…" : "Done"}</button></div>}</form>
  </Modal>;
}
type ConnectedApp = { clientId: string; clientName: string; redirectHost: string; scopes: string[]; createdAt: number; lastUsedAt: number };
/** Date and time, e.g. "13 Dec 2026, 19:28", so connections made on the same day can be told apart. */
const shortDate = (ms: number) => new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/** Account > Connected apps: AI apps connected through the MCP server, each with Disconnect. */
function ConnectedApps({ listApps, disconnect }: { listApps: () => Promise<ConnectedApp[]>; disconnect: (clientId: string) => Promise<void> }) {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState("");
  useEffect(() => { listApps().then(setApps).catch(() => setError("Connected apps couldn't be loaded.")); }, [listApps]);
  async function remove(app: ConnectedApp) {
    setRemoving(app.clientId); setError("");
    try { await disconnect(app.clientId); setApps(list => (list ?? []).filter(a => a.clientId !== app.clientId)); }
    catch { setError("Disconnecting failed. Please try again."); }
    finally { setRemoving(""); }
  }
  const perms = (app: ConnectedApp) => ["read", ...(app.scopes.includes("notes:write") ? ["create and edit"] : []), ...(app.scopes.includes("private:read") ? ["private details"] : [])].join(", ");
  return <section className="connected-apps"><h3>Connected apps</h3>
    {error && <p className="delete-error" role="alert">{error}</p>}
    {apps === null ? !error && <p>Loading…</p> : !apps.length ? <p>No AI apps are connected. Select Connect AI app at the top of the page to see how.</p>
      : <ul>{apps.map(app => <li key={app.clientId}><div><strong>{app.clientName}</strong><small>{app.redirectHost} · can {perms(app)} · connected {shortDate(app.createdAt)}, last used {shortDate(app.lastUsedAt)}</small></div><button className="button ghost" disabled={removing === app.clientId} onClick={() => void remove(app)}>{removing === app.clientId ? "Disconnecting…" : "Disconnect"}</button></li>)}</ul>}
  </section>;
}

/** AI activity: changes AI apps made through Locked Notes in the last 30 days, each with Undo. Opened from Account. */
export function ActivityDialog({ listActivity, undo, busy, onBack, onClose }: { listActivity: () => Promise<Activity[]>; undo: (id: string) => Promise<void>; busy: boolean; onBack: () => void; onClose: () => void }) {
  const [entries, setEntries] = useState<Activity[] | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [working, setWorking] = useState("");
  useEffect(() => { listActivity().then(setEntries).catch(() => setError("AI activity couldn't be loaded.")); }, [listActivity]);
  async function undoEntry(entry: Activity) {
    setWorking(entry.id); setError(""); setStatus("");
    try {
      await undo(entry.id);
      setEntries(list => (list ?? []).map(e => e.id === entry.id ? { ...e, undone: true } : e));
      setStatus("Undone: " + entry.summary + ".");
    } catch (err) { setError(err instanceof Error ? err.message : "Undo didn't finish. Please try again."); }
    finally { setWorking(""); }
  }
  const when = (ms: number) => new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  return <Modal title="AI activity" description="What connected AI apps changed in your vault in the last 30 days" onClose={() => { if (!working) onClose(); }}>
    <div className="guide">
      {status && <p className="import-result" role="status"><Check size={15}/>{status}</p>}
      {error && <p className="delete-error" role="alert">{error}</p>}
      <section className="connected-apps activity-list">
        {entries === null ? !error && <p>Loading…</p> : !entries.length ? <p>No AI app has changed your vault in the last 30 days.</p>
          : <ul>{entries.map(entry => <li key={entry.id} className={entry.undone ? "undone" : undefined}><div><strong>{entry.summary}</strong><small>{entry.clientName} · {when(entry.at)}</small></div>
            {entry.undone ? <span className="activity-undone"><Check size={14}/>Undone</span>
              : <button className="button ghost" disabled={busy || !!working} onClick={() => void undoEntry(entry)}>{working === entry.id ? "Undoing…" : "Undo"}</button>}</li>)}</ul>}
      </section>
      <p className="form-tip"><Info size={16}/>Undo puts things back as they were before that change. If a note was changed again afterwards, undo the newer change first, or edit it yourself.</p>
    </div>
    <div className="modal-foot"><button className="button ghost" disabled={!!working} onClick={onBack}>Back to account</button><button className="button primary" disabled={!!working} onClick={onClose}>Done</button></div>
  </Modal>;
}

export function Account({ name, email, photo, ready, busy, onExport, onImport, listApps, disconnectApp, onActivity, onSignOut, onDelete, onClose }: { name: string; email?: string | null; photo?: string | null; ready: boolean; busy: boolean; onExport: () => void; onImport: (file: File) => Promise<string | null>; listApps: () => Promise<ConnectedApp[]>; disconnectApp: (clientId: string) => Promise<void>; onActivity: () => void; onSignOut: () => void; onDelete: () => Promise<void>; onClose: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [imported, setImported] = useState("");
  const [importError, setImportError] = useState("");
  async function pick(file: File | undefined) {
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    setImported(""); setImportError("");
    try { const result = await onImport(file); if (result) setImported(result); }
    catch (err) { setImportError(err instanceof Error ? err.message : "This file couldn't be imported."); }
  }
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const confirmed = typed.trim() === "DELETE";
  async function remove() {
    if (!confirmed || working) return;
    setError(""); setWorking(true);
    try { await onDelete(); }
    catch (err) { setError(err instanceof Error ? err.message : "Deletion didn't finish. Please try again."); setWorking(false); }
  }
  const cancel = () => { setConfirming(false); setTyped(""); setError(""); };
  return <Modal title="Your account" description="Signed in with Google" onClose={() => { if (!working) onClose(); }}>
    <div className="guide">
      <div className="account-id"><span className="account-avatar large"><Avatar photo={photo} size={46}/></span><section><h3>{name}</h3>{email && email !== name && <p>{email}</p>}</section></div>
      <p>Your notes are saved in your private workspace. Sign in with the same Google account to access them on another device.</p>
      <p>Export a JSON copy of your vault for portability. This file contains your notes in readable text; keep it private. Import a file to add anything in it that isn't already in your vault; nothing here is replaced.</p>
      <div className="account-files"><button className="button secondary" disabled={!ready || busy} onClick={onExport}><Download size={15}/>Export vault</button><button className="button secondary" disabled={!ready || busy} onClick={() => fileRef.current?.click()}><Upload size={15}/>Import from file</button><input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={e => void pick(e.target.files?.[0])}/></div>
      {imported && <p className="import-result" role="status"><Check size={15}/>{imported}</p>}
      {importError && <p className="delete-error" role="alert">{importError}</p>}
      <ConnectedApps listApps={listApps} disconnect={disconnectApp}/>
      <section className="ai-activity-link"><h3>AI activity</h3><p>See what connected AI apps changed in your vault in the last 30 days, and undo a change.</p><button className="button secondary" disabled={!ready} onClick={onActivity}><History size={15}/>Open AI activity</button></section>
      <UsageStats/>
      {!confirming ? <section className="delete-account"><h3>Delete my data</h3><p>Permanently delete your notes, collections, saved contexts and AI activity, and remove your Locked Notes sign-in.</p><button className="button delete-context" disabled={busy} onClick={() => setConfirming(true)}><Trash2 size={15}/>Delete my data</button></section>
      : <form className="delete-account confirming" onSubmit={e => { e.preventDefault(); void remove(); }}>
        <h3>Delete everything?</h3>
        <p>This permanently deletes all your notes, collections and saved contexts, and removes your Locked Notes sign-in. It can't be undone. Export your vault first if you want a copy.</p>
        <label>Type DELETE to confirm<input value={typed} onChange={e => setTyped(e.target.value)} autoFocus autoComplete="off" spellCheck={false} disabled={working}/></label>
        <p className="form-tip"><LockKeyhole size={16}/>Google will ask you to confirm it's you.</p>
        {error && <p className="delete-error" role="alert">{error}</p>}
        <div className="delete-actions"><button type="button" className="button ghost" disabled={working} onClick={cancel}>Cancel</button><button type="submit" className="button danger" disabled={!confirmed || working}>{working ? "Deleting…" : "Delete permanently"}</button></div>
      </form>}
    </div>
    <div className="modal-foot"><button className="button ghost" disabled={busy} onClick={onSignOut}><LogOut size={16}/>Sign out</button></div>
  </Modal>;
}

export function Guide({ onClose }: { onClose: () => void }) {
  return <Modal title="Using Locked Notes" description="Carry the details that matter into your next AI chat." onClose={onClose}>
  <div className="guide">
    <div><span className="tile violet"><Plus size={20}/></span><section><h3>Save a reusable note</h3><p>Use New note to write a preference, instruction, or project detail. Select a collection for the chats it belongs to.</p></section></div>
    <div><span className="tile mint"><SlidersHorizontal size={20}/></span><section><h3>Choose your context</h3><p>Copy a single note from its card, or select Build context on any note to start from it and add more. Star frequently used notes to find them quickly.</p></section></div>
    <div><span className="tile peach"><Copy size={20}/></span><section><h3>Paste into your AI chat</h3><p>Paste the copied text into ChatGPT, Claude, or another assistant. After editing a note, copy it again to bring the update into a conversation.</p></section></div>
    <div><span className="tile gold"><Package size={20}/></span><section><h3>Reuse and export</h3><p>Choose a destination to format your context for a new chat, a Claude Project, ChatGPT custom instructions, or a CLAUDE.md or AGENTS.md file. Give it a name and it saves automatically, destination included. Reopen it from Saved contexts in the sidebar.</p></section></div>
    <div><span className="tile pink"><EyeOff size={20}/></span><section><h3>Keep details private</h3><p>Select words in a note and choose Mark as private. They are copied as placeholders such as [PRIVATE] unless you choose to show them.</p></section></div>
    <div><span className="tile blue"><History size={20}/></span><section><h3>Move a long chat to a new one</h3><p>When a chat gets too long, select Chat handoff on the home screen and paste the summary your chat writes. It saves when you close the window and appears under Handoffs in the sidebar; your {handoffLimit} latest are kept. Select Build context on it to start a fresh chat where you left off.</p></section></div>
    <p className="form-tip"><LockKeyhole size={16}/>Sign in with Google to keep a private vault across devices. Everyone starts with an empty vault and templates to help write the first notes.</p>
  </div><div className="modal-foot"><button className="button primary" onClick={onClose}>Got it</button></div></Modal>;
}

const connectSteps: Record<"claude" | "chatgpt" | "other", { label: string; steps: string[] }> = {
  claude: { label: "Claude", steps: ["Open Claude and go to Settings → Connectors.", "Select Add custom connector.", "Name it Locked Notes and paste the server URL.", "Select Add, then Connect."] },
  chatgpt: { label: "ChatGPT", steps: ["Open ChatGPT and go to Settings → Apps & Connectors.", "If you don't see an option to add your own connector, turn on Developer mode under Advanced settings.", "Create a connector named Locked Notes, paste the server URL and choose OAuth sign-in.", "Save it, then select Connect."] },
  other: { label: "Other apps", steps: ["Find where your AI app adds an MCP server or custom connector (often under Settings → Connectors or Integrations).", "Paste the server URL. Choose OAuth if the app asks how to sign in.", "Select Connect."] },
};

/** Connect AI app: how to add Locked Notes to Claude, ChatGPT or another MCP app. Opened from the top bar. */
export function ConnectApp({ signedIn, onBuild, onClose }: { signedIn: boolean; onBuild: () => void; onClose: () => void }) {
  const [app, setApp] = useState<keyof typeof connectSteps>("claude");
  const [copied, setCopied] = useState(false);
  const url = mcpServerUrl ? mcpServerUrl + "/mcp" : "";
  async function copy() { if (await copyText(url)) { setCopied(true); setTimeout(() => setCopied(false), 1800); } }
  return <Modal title="Connect an AI app" description="Let Claude, ChatGPT or another AI app read and update your vault from a chat." onClose={onClose}>
    <div className="guide connect-app">
      <section><h3>1. Copy the server URL</h3>
        {url ? <div className="connect-url"><input aria-label="Locked Notes server URL" readOnly value={url} onFocus={e => e.target.select()}/><button className="button secondary" onClick={() => void copy()}>{copied ? <Check size={15}/> : <Copy size={15}/>}{copied ? "Copied" : "Copy"}</button></div>
        : <p className="delete-error" role="alert">Connecting AI apps isn't set up on this copy of the site yet.</p>}</section>
      <section><h3>2. Add it in your AI app</h3>
        <div className="filter-tabs connect-tabs" role="group" aria-label="AI app">{(Object.keys(connectSteps) as (keyof typeof connectSteps)[]).map(k => <button key={k} className={app === k ? "filter on" : "filter"} aria-pressed={app === k} onClick={() => setApp(k)}>{connectSteps[k].label}</button>)}</div>
        <ol className="connect-steps">{connectSteps[app].steps.map(step => <li key={step}>{step}</li>)}</ol>
        <p className="connect-note">Menu names can differ a little between app versions and plans.</p></section>
      <section><h3>3. Sign in and approve</h3><p>Your AI app opens Locked Notes. Sign in with Google and choose what the app may do. Reading is always included. You can let it create and edit notes too, and it can never delete anything.</p></section>
      <section><h3>4. Ask in plain words</h3><p>Try "What's in my Locked Notes vault?" or "Save a handoff of this chat to Locked Notes". Say "Locked Notes" so the app doesn't use its own memory instead.</p></section>
      <p className="form-tip"><LockKeyhole size={16}/>{signedIn ? "See and disconnect connected apps, and undo what an AI changed, in Account." : "Connected apps use your signed-in vault. Notes in this guest vault aren't shared with them."}</p>
      <div className="connect-fallback"><MessageSquareText size={18}/><p>App doesn't support connectors? Use Build context to copy your notes and paste them into any chat.</p><button className="button ghost" onClick={onBuild}><Layers3 size={15}/>Build context</button></div>
    </div>
    <div className="modal-foot"><button className="button primary" onClick={onClose}>Done</button></div>
  </Modal>;
}

/** Account > Usage stats: change the choice made in the banner. */
function UsageStats() {
  const consent = useConsent();
  if (!analyticsAvailable) return null;
  return <section className="usage-stats"><h3>Usage stats</h3>
    <label className="stats-switch"><input type="checkbox" checked={consent === "yes"} onChange={e => setConsent(e.target.checked ? "yes" : "no")}/><span>Share anonymous usage stats</span></label>
    <p>Counts page visits with Google Analytics to help improve Locked Notes. Your notes are never sent. Turning this off stops it and removes its cookies.</p></section>;
}
