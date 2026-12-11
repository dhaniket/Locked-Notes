import { useEffect, useRef, useState } from "react";
import { Check, CheckCheck, ChevronDown, ClipboardList, Copy, Download, EyeOff, History, Layers3, LockKeyhole, Package, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { colors, countPrivate, defaultSessionTitle, formatContext, handoffPrompt, icons, mergeSelection, targetInfo, targets, types, type Action, type Fields, type Note, type Target, type Vault } from "./lib/vault";
import { copyText, downloadText, Modal, Tile, noteIcons } from "./ui";
export type Mutate = (action: Action) => Promise<boolean>;

export function Editor({ note, vault, initialCollection, mutate, onClose, busy, guest, notify }: { note?: Note; vault: Vault; initialCollection: string; mutate: Mutate; onClose: () => void; busy: boolean; guest: boolean; notify: (msg: string) => void }) {
  const [title, setTitle] = useState(note?.title || "");
  const [text, setText] = useState(note?.text || "");
  const [type, setType] = useState<Note["type"]>(note?.type || "Preference");
  const [collectionId, setCollection] = useState(note?.collectionId || initialCollection);
  const [color, setColor] = useState<Note["color"]>(note?.color || "violet");
  const [deleting, setDeleting] = useState(false);
  const [localError, setLocalError] = useState("");
  const [chosenIcon, setChosenIcon] = useState<Note["icon"] | undefined>(note?.icon);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const privateCount = countPrivate(text);
  function markPrivate() {
    const el = textRef.current;
    if (!el) return;
    const start = el.selectionStart, end = el.selectionEnd;
    const chosen = text.slice(start, end);
    if (!chosen.trim()) { setLocalError("Select the words to keep private, then choose Mark as private."); return; }
    if (/[[\]]/.test(chosen)) { setLocalError("A private detail can't contain square brackets."); return; }
    setText(text.slice(0, start) + "[[" + chosen + "]]" + text.slice(end)); setLocalError("");
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start, end + 4); });
  }
  const icon = chosenIcon || ({ Preference: "pen", Context: "layers", Instruction: "list", Session: "history" } as const)[type];
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !text.trim()) { setLocalError("Enter a title and some note content."); return; }
    const fields: Fields = { title: title.trim(), text: text.trim(), type, collectionId, color, icon };
    if (await mutate(note ? { kind: "edit", id: note.id, fields } : { kind: "create", fields })) { notify(guest ? "Note saved in this demo tab." : "Note saved to your vault."); onClose(); }
  }
  return <Modal title={deleting ? "Delete this note?" : note ? "Edit note" : "New note"} description={deleting ? "“" + note?.title + "” will be removed from this workspace." : "Save a detail you want your AI to remember."} onClose={() => !busy && onClose()}>
    {deleting ? <div className="modal-foot"><button className="button ghost" onClick={() => setDeleting(false)}>Keep note</button><button className="button danger" disabled={busy} onClick={async () => { if (note && await mutate({ kind: "remove", id: note.id })) { notify("Note deleted."); onClose(); } }}>Delete note</button></div> :
    <form onSubmit={save}><div className="form-body">
      <label>Title<input required autoFocus maxLength={100} value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. How I like code reviews"/></label>
      <div className="form-row"><label>Note type<span className="select-wrap"><select value={type} onChange={e => setType(e.target.value as Note["type"])}>{types.map(t => <option key={t}>{t}</option>)}</select><ChevronDown size={15}/></span></label>
      <label>Collection<span className="select-wrap"><select value={collectionId} onChange={e => setCollection(e.target.value)}>{vault.collections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select><ChevronDown size={15}/></span></label></div>
      <label>Note content<textarea ref={textRef} required maxLength={16000} rows={6} value={text} onChange={e => setText(e.target.value)} placeholder="Write the context, preference, or instruction to reuse…"/>
        <span className="text-tools"><button type="button" className="text-link" onMouseDown={e => e.preventDefault()} onClick={markPrivate}><EyeOff size={13}/>Mark as private</button><small className="field-count">{privateCount > 0 && privateCount + " private · "}{text.length.toLocaleString()} / 16,000 characters</small></span></label>
      <p className="form-tip"><EyeOff size={14}/>Private details are written as [[Acme Corp]] and copied as [PRIVATE]. Add a label, as in [[CLIENT: Acme Corp]], to copy it as [CLIENT].</p>
      <fieldset><legend>Note color</legend><div className="swatches">{colors.map(c => <button key={c} type="button" aria-label={c} aria-pressed={color === c} className={"swatch " + c} onClick={() => setColor(c)}>{color === c && <Check size={15}/>}</button>)}</div></fieldset>
      <fieldset><legend>Note icon</legend><div className="icon-options">{icons.map(key => { const Icon = noteIcons[key]; return <button type="button" key={key} className="icon-choice" aria-label={key + " icon"} aria-pressed={icon === key} onClick={() => setChosenIcon(key)}><Icon size={17}/></button>; })}</div></fieldset>
      {localError && <p role="alert">{localError}</p>}
      {guest && <p className="form-tip"><LockKeyhole size={14}/>Demo changes stay in this tab. Sign in for your own vault.</p>}
    </div><div className="modal-foot">{note && <button className="icon delete" type="button" aria-label="Delete note" onClick={() => setDeleting(true)}><Trash2 size={18}/></button>}<button className="button ghost" type="button" onClick={onClose}>Cancel</button><button className="button primary" disabled={busy}>{busy ? "Saving…" : "Save note"}</button></div></form>}
  </Modal>;
}
export function NewCollection({ mutate, onClose, busy, notify }: { mutate: Mutate; onClose: () => void; busy: boolean; notify: (msg: string) => void }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<Note["color"]>("violet");
  return <Modal title="New collection" description="Group notes for a project, topic, or recurring chat." onClose={onClose}>
    <form onSubmit={async e => { e.preventDefault(); if (name.trim() && await mutate({ kind: "collection", name: name.trim(), color })) { notify("Collection created."); onClose(); } }}><div className="form-body">
    <label>Collection name<input required maxLength={45} autoFocus placeholder="e.g. Backend interview prep" value={name} onChange={e => setName(e.target.value)}/></label>
    <fieldset><legend>Collection color</legend><div className="swatches">{colors.map(c => <button key={c} aria-label={c} type="button" aria-pressed={color === c} className={"swatch " + c} onClick={() => setColor(c)}>{color === c && <Check size={15}/>}</button>)}</div></fieldset></div>
    <div className="modal-foot"><button type="button" className="button ghost" onClick={onClose}>Cancel</button><button className="button primary" disabled={!name.trim() || busy}>Create collection</button></div></form>
  </Modal>;
}
export function Builder({ vault, initialCollection, initialIds, initialBundle, mutate, busy, notify, onClose }: { vault: Vault; initialCollection?: string; initialIds?: string[]; initialBundle?: string; mutate: Mutate; busy: boolean; notify: (msg: string) => void; onClose: () => void }) {
  const bundles = vault.bundles ?? [];
  const startBundle = bundles.find(b => b.id === initialBundle);
  const [collection, setCollection] = useState(initialIds?.length || startBundle ? "all" : initialCollection || "all");
  const [ids, setIds] = useState<string[]>(initialIds ?? startBundle?.noteIds ?? []);
  const [bundleId, setBundleId] = useState(startBundle?.id ?? "");
  const [bundleName, setBundleName] = useState("");
  const [pendingName, setPendingName] = useState("");
  const [target, setTarget] = useState<Target>("chat");
  const [hidePrivate, setHidePrivate] = useState(true);
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const bundle = bundles.find(b => b.id === bundleId);
  const notes = vault.notes.filter(n => collection === "all" || n.collectionId === collection);
  const selected = vault.notes.filter(n => ids.includes(n.id));
  const content = formatContext(selected, vault.collections, target, hidePrivate);
  const info = targetInfo[target];
  const over = info.limit ? content.length - info.limit : 0;
  const privateCount = selected.reduce((sum, n) => sum + countPrivate(n.title) + countPrivate(n.text), 0);
  const unchanged = !!bundle && bundle.noteIds.length === ids.length && bundle.noteIds.every(id => ids.includes(id));
  // Select a newly saved bundle once the vault containing it arrives.
  useEffect(() => {
    if (!pendingName) return;
    const saved = bundles.find(b => b.name.toLowerCase() === pendingName.toLowerCase());
    if (saved) { setBundleId(saved.id); setPendingName(""); setBundleName(""); }
  }, [bundles, pendingName]);
  const reset = () => { setCopied(false); setManual(false); };
  const toggle = (id: string) => { setIds(prev => prev.includes(id) ? prev.filter(s => s !== id) : [...prev, id]); reset(); };
  function pickBundle(id: string) {
    setBundleId(id); reset();
    const chosen = bundles.find(b => b.id === id);
    if (chosen) { setIds(chosen.noteIds.filter(n => vault.notes.some(note => note.id === n))); setCollection("all"); }
  }
  async function saveBundle(e: React.FormEvent) {
    e.preventDefault();
    const name = bundleName.trim();
    if (!name || !ids.length) return;
    if (await mutate({ kind: "bundle", name, noteIds: ids })) { setPendingName(name); notify("Bundle saved. Find it under Bundles in the sidebar."); }
  }
  async function updateBundle() {
    if (bundle && await mutate({ kind: "bundle", id: bundle.id, name: bundle.name, noteIds: ids })) notify("Bundle updated.");
  }
  async function removeBundle() {
    if (bundle && window.confirm("Delete the bundle \u201c" + bundle.name + "\u201d? Its notes are kept.") && await mutate({ kind: "remove-bundle", id: bundle.id })) { setBundleId(""); notify("Bundle deleted. Its notes are kept."); }
  }
  async function copy() { const ok = await copyText(content); setCopied(ok); setManual(!ok); }
  return <Modal title="Context builder" description="Choose what your AI should know, and where it's going." onClose={onClose} wide>
    <div className="builder-layout"><section>
    <label className="select-wrap builder-select"><select aria-label="Start from a bundle" value={bundleId} onChange={e => pickBundle(e.target.value)}><option value="">Pick notes yourself</option>{bundles.map(b => <option key={b.id} value={b.id}>Bundle: {b.name}</option>)}</select><ChevronDown size={15}/></label>
    <label className="select-wrap builder-select"><select aria-label="Filter notes by collection" value={collection} onChange={e => setCollection(e.target.value)}><option value="all">All collections</option>{vault.collections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select><ChevronDown size={15}/></label>
    <div className="pick-actions"><button type="button" className="text-link" disabled={!notes.length} onClick={() => { setIds(prev => mergeSelection(prev, notes.map(n => n.id), true)); reset(); }}>Select visible</button><button type="button" className="text-link" disabled={!ids.length} onClick={() => { setIds([]); reset(); }}>Clear all</button></div>
    <div className="pick-list">{notes.map(n => <label key={n.id} className={"pick-row" + (ids.includes(n.id) ? " picked" : "")}><input type="checkbox" checked={ids.includes(n.id)} onChange={() => toggle(n.id)}/><Tile icon={n.icon} color={n.color} small/><span>{n.title}</span></label>)}{!notes.length && <p className="muted">This collection is empty.</p>}</div>
    {bundle ? <div className="bundle-bar"><Package size={15}/><span className="ellipsis">{bundle.name}</span><button type="button" className="button secondary" disabled={busy || !ids.length || unchanged} onClick={updateBundle}>{unchanged ? "Saved" : "Update bundle"}</button><button type="button" className="icon" aria-label={"Delete bundle " + bundle.name} disabled={busy} onClick={removeBundle}><Trash2 size={16}/></button></div>
    : <form className="bundle-bar" onSubmit={saveBundle}><input aria-label="Bundle name" placeholder="Name this selection to reuse it…" maxLength={45} value={bundleName} onChange={e => setBundleName(e.target.value)}/><button className="button secondary" disabled={busy || !ids.length || !bundleName.trim()}>Save bundle</button></form>}
    </section>
    <section className="preview"><div className="preview-head"><h3><ClipboardList size={17}/>Preview</h3><label className="select-wrap"><select aria-label="Destination" value={target} onChange={e => { setTarget(e.target.value as Target); reset(); }}>{targets.map(t => <option key={t} value={t}>{targetInfo[t].label}</option>)}</select><ChevronDown size={15}/></label></div>
    {privateCount > 0 ? <label className="private-toggle"><input type="checkbox" checked={hidePrivate} onChange={e => { setHidePrivate(e.target.checked); reset(); }}/><EyeOff size={14}/>Hide {privateCount} private {privateCount === 1 ? "detail" : "details"}</label>
      : <p className="private-hint"><EyeOff size={13}/>Tip: wrap details in [[ ]] in a note to hide them here.</p>}
    {content ? <textarea aria-label="Context preview" readOnly value={content} onFocus={e => manual && e.target.select()}/> : <div className="preview-empty"><Layers3 size={27}/><p>Select notes or a bundle to preview your context.</p></div>}</section></div>
    <div className="builder-foot"><span className={over > 0 ? "over-limit" : ""}>{manual ? "Select and copy the preview above." : over > 0 ? over.toLocaleString() + " characters over the " + info.limit!.toLocaleString() + "-character limit. Remove or shorten notes."
      : selected.length + (selected.length === 1 ? " note" : " notes") + " · " + content.length.toLocaleString() + (info.limit ? " / " + info.limit.toLocaleString() : "") + " characters"}</span>
    <span className="foot-actions">{info.file && <button className="button secondary" disabled={!selected.length} onClick={() => { downloadText(info.file!, content, "text/markdown"); notify(info.file + " downloaded."); }}><Download size={16}/>Download</button>}<button className="button primary" disabled={!selected.length} onClick={copy}>{copied ? <CheckCheck size={17}/> : <Copy size={16}/>} {copied ? "Copied" : "Copy"}</button></span></div>
    <div className="handoff"><span>{info.hint}</span>{target === "chat" && copied && <><a href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">ChatGPT</a><a href="https://claude.ai/new" target="_blank" rel="noopener noreferrer">Claude</a></>}{target === "project" && <a href="https://claude.ai/projects" target="_blank" rel="noopener noreferrer">Claude Projects</a>}</div>
  </Modal>;
}
export function Handoff({ vault, initialCollection, mutate, onClose, onSaved, busy, guest, notify }: { vault: Vault; initialCollection: string; mutate: Mutate; onClose: () => void; onSaved: () => void; busy: boolean; guest: boolean; notify: (msg: string) => void }) {
  const [title, setTitle] = useState(defaultSessionTitle);
  const [collectionId, setCollection] = useState(initialCollection);
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const [localError, setLocalError] = useState("");
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !text.trim()) { setLocalError("Paste the summary from your chat and give it a title."); return; }
    const fields: Fields = { title: title.trim(), text: text.trim(), type: "Session", collectionId, color: "blue", icon: "history" };
    if (await mutate({ kind: "create", fields })) { notify(guest ? "Session saved in this demo tab." : "Session saved to your vault."); onSaved(); }
  }
  return <Modal title="Chat handoff" description="Save where a long chat left off, then continue it in a fresh one." onClose={() => !busy && onClose()}>
    <form onSubmit={save}><div className="form-body">
      <section className="handoff-step"><h3><span className="step-num">1</span>Ask your current chat for a summary</h3>
        <p>Copy this prompt and send it in the chat you want to continue.</p>
        <textarea aria-label="Summary prompt" readOnly rows={3} value={handoffPrompt} onFocus={e => e.target.select()}/>
        <button type="button" className="button secondary" onClick={async () => { const ok = await copyText(handoffPrompt); setCopied(ok); if (!ok) setLocalError("Copy failed. Select the prompt text and copy it manually."); }}>{copied ? <CheckCheck size={16}/> : <Copy size={16}/>}{copied ? "Prompt copied" : "Copy prompt"}</button>
      </section>
      <section className="handoff-step"><h3><span className="step-num">2</span>Paste the summary here</h3>
        <label>Summary<textarea required maxLength={16000} rows={7} value={text} onChange={e => setText(e.target.value)} placeholder="Goal, Decisions made, Current state, Open questions, Next steps…"/><small className="field-count">{text.length.toLocaleString()} / 16,000 characters</small></label>
        <div className="form-row"><label>Title<input required maxLength={100} value={title} onChange={e => setTitle(e.target.value)}/></label>
        <label>Collection<span className="select-wrap"><select value={collectionId} onChange={e => setCollection(e.target.value)}>{vault.collections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select><ChevronDown size={15}/></span></label></div>
      </section>
      {localError && <p role="alert">{localError}</p>}
      <p className="form-tip"><History size={14}/>Next, the context builder opens with this session and your starred notes, ready to paste into a new chat.</p>
    </div><div className="modal-foot"><button className="button ghost" type="button" onClick={onClose}>Cancel</button><button className="button primary" disabled={busy || !text.trim()}>{busy ? "Saving…" : "Save and start new chat"}</button></div></form>
  </Modal>;
}
export function Guide({ onClose }: { onClose: () => void }) {
  return <Modal title="Using Locked Notes" description="Carry the details that matter into your next AI chat." onClose={onClose}>
  <div className="guide">
    <div><span className="tile violet"><Plus size={20}/></span><section><h3>Save a reusable note</h3><p>Use New note to write a preference, instruction, or project detail. Select a collection for the chats it belongs to.</p></section></div>
    <div><span className="tile mint"><SlidersHorizontal size={20}/></span><section><h3>Choose your context</h3><p>Copy a single note from its card, or use Build context to combine several. Star frequently used notes to find them quickly.</p></section></div>
    <div><span className="tile peach"><Copy size={20}/></span><section><h3>Paste into your AI chat</h3><p>Paste the copied text into ChatGPT, Claude, or another assistant. After editing a note, copy it again to bring the update into a conversation.</p></section></div>
    <div><span className="tile gold"><Package size={20}/></span><section><h3>Reuse and export</h3><p>Save a selection as a bundle to reuse it. Choose a destination to format it for a new chat, a Claude Project, ChatGPT custom instructions, or a CLAUDE.md or AGENTS.md file.</p></section></div>
    <div><span className="tile pink"><EyeOff size={20}/></span><section><h3>Keep details private</h3><p>Select words in a note and choose Mark as private. They are copied as placeholders such as [PRIVATE] unless you choose to show them.</p></section></div>
    <div><span className="tile blue"><History size={20}/></span><section><h3>Continue a long chat</h3><p>When a chat gets too long, use Chat handoff to save a summary as a Session note. Select Continue on that note to start a fresh chat where you left off.</p></section></div>
    <p className="form-tip"><LockKeyhole size={16}/>Sign in with Google to keep a private vault across devices. New accounts start with seven editable examples.</p>
  </div><div className="modal-foot"><button className="button primary" onClick={onClose}>Got it</button></div></Modal>;
}
