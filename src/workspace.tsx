import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownWideNarrow, Check, ChevronDown, ChevronRight, CircleHelp, Copy, EyeOff, FileText, Folder, Grid2X2, History, Layers3, LayoutDashboard, List, LockKeyhole, LogIn, LogOut, Menu, Package, PanelLeft, Plus, Search, Sparkles, Star, UserRound, X } from "lucide-react";
import { actionSchema, applyAction, continueSelection, countPrivate, editedDemoNotes, redactPrivate, exportVault, starterVault, types, vaultSchema, type Action, type Note, type Vault } from "./lib/vault";
import { Builder, Editor, Guide, Handoff, NewCollection } from "./dialogs";
import { copyText, Modal, Tile } from "./ui";

import type { User } from "firebase/auth";
import { googleSignIn, logOut } from "./lib/firebase";

type Popup = { kind: "edit"; id?: string } | { kind: "builder"; ids?: string[]; latestSession?: boolean; bundleId?: string } | { kind: "handoff" | "collection" | "guide" | "account" | "manual" };
const sessionKey = "locked-notes.demo.v1";
const navLabels: Record<string,string> = { overview: "Overview", starred: "Starred notes" };
const filterLabels = { Preference: "Preferences", Context: "Context", Instruction: "Instructions", Session: "Sessions" };

export default function Workspace({ account }: { account: User | null }) {
  const [vault, setVault] = useState<Vault>(() => { const initial = starterVault(); return account ? { ...initial, notes: [] } : initial; });
  const user = account ? account.displayName || account.email || "Personal account" : null;
  const [version, setVersion] = useState(0);
  const [pendingImport, setPendingImport] = useState<ReturnType<typeof editedDemoNotes>>([]);
  const [shortcut, setShortcut] = useState("Ctrl K");
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const popupVersion = useRef(0);
  const [nav, setNav] = useState("overview");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All notes");
  const [sort, setSort] = useState("recent");
  const [view, setView] = useState("grid");
  const [menu, setMenu] = useState(false);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [message, setMessage] = useState("");
  const [copiedId, setCopiedId] = useState("");
  const [manualText, setManualText] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = useCallback((value: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setMessage(value); toastTimer.current = setTimeout(() => setMessage(""), 4500);
  }, []);
  const load = useCallback(async () => {
    setLoadError(false); setReady(false);
    try {
      if (account) {
        const { accessVault } = await import("./lib/storage");
        const result = await accessVault(account.uid);
        setVault(result.data); setVersion(result.version);
        try {
          if (sessionStorage.getItem(sessionKey + ".handoff") === "yes") {
            const draft = sessionStorage.getItem(sessionKey);
            if (draft) setPendingImport(editedDemoNotes(vaultSchema.parse(JSON.parse(draft))));
          }
        } catch {}
      }
      else {
        let saved: Vault = starterVault();
        let s: string | null = null;
        try { s = sessionStorage.getItem(sessionKey); } catch { /* A read-only sample remains usable if browser storage is blocked. */ }
        if (s) saved = vaultSchema.parse(JSON.parse(s));
        setVault(saved);
      }
      setReady(true);
    } catch { setLoadError(true); setReady(false); }
  }, [account]);
  useEffect(() => {
    void load();
    if (/Mac|iPhone|iPad/.test(navigator.platform)) setShortcut("⌘ K");
  }, [load]);
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !popup) { event.preventDefault(); searchRef.current?.focus(); }
      if (event.key === "Escape") setMenu(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [popup]);
  useEffect(() => { if (!copiedId) return; const timer = setTimeout(() => setCopiedId(""), 2200); return () => clearTimeout(timer); }, [copiedId]);

  async function mutate(action: Action) {
    if (saving.current || !ready) return false;
    if (account && popup?.kind === "edit" && popup.id && popupVersion.current !== version) {
      window.dispatchEvent(new CustomEvent("vault-action-error", { detail: "This editor is based on an older vault revision. Copy any unsaved text, close the editor, and reopen the note before saving." }));
      return false;
    }
    saving.current = true; setBusy(true);
    try {
      if (!user) {
        const next = applyAction(vault, actionSchema.parse(action));
        try { sessionStorage.setItem(sessionKey, JSON.stringify(next)); } catch { throw new Error("This tab could not save your demo change. Sign in to use a private vault."); }
        setVault(next);
      } else {
        if (!account) throw new Error("Please sign in again.");
        const { accessVault, StaleVault } = await import("./lib/storage");
        const result = await accessVault(account.uid, { action, version }).catch(async error => {
          if (error instanceof StaleVault) {
            await load();
            if (popup?.kind === "edit" && popup.id) {
              popupVersion.current = -1;
              throw new Error("Your vault changed in another tab. Copy any unsaved text, close this editor, and reopen the note before saving.");
            }
          }
          throw error;
        });
        setVersion(result.version); setVault(result.data);
      }
      return true;
    } catch (error) { const detail = error instanceof Error ? error.message : "Please try again."; if (popup) window.dispatchEvent(new CustomEvent("vault-action-error", { detail })); else notify(detail); return false; }
    finally { saving.current = false; setBusy(false); }
  }
  const currentCollection = vault.collections.find(c => c.id === nav);
  const section = navLabels[nav] ?? currentCollection?.name ?? "Overview";
  const scoped = vault.notes.filter(n => nav === "overview" || (nav === "starred" ? n.starred : n.collectionId === nav));
  const visible = scoped.filter(n => (filter === "All notes" || n.type === filter) && (n.title + " " + n.text + " " + n.type + " " + (vault.collections.find(c => c.id === n.collectionId)?.name || "")).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b) => sort === "az" ? a.title.localeCompare(b.title) : sort === "old" ? a.updatedAt - b.updatedAt : b.updatedAt - a.updatedAt);
  const open = (p: Popup) => { popupVersion.current = version; setMenu(false); setMessage(""); setPopup(p); };
  const navigate = (to: string) => { setNav(to); setQuery(""); setFilter("All notes"); setMenu(false); };
  const close = () => { if (!busy) setPopup(null); };
  const label = user ? "Personal workspace" : "Demo workspace";
  async function copyNote(n: Note) {
    const hidden = countPrivate(n.text);
    const text = redactPrivate(n.text);
    if (await copyText(text)) { setCopiedId(n.id); notify(hidden ? "Note copied with private details hidden." : "Note copied. Paste it into your AI chat."); }
    else { setManualText(text); open({ kind: "manual" }); }
  }
  const newNote = () => { if (ready) open({ kind: "edit" }); };
  function downloadBackup() {
    if (!ready) return;
    const url = URL.createObjectURL(new Blob([exportVault(vault)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url; link.download = "locked-notes-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify("Vault exported. Keep the file private.");
  }
  const signInLink = <button className="button signin" onClick={async () => {
    try {
      try { sessionStorage.setItem(sessionKey + ".handoff", "yes"); } catch {}
      await googleSignIn();
    } catch (err) { notify(err instanceof Error ? err.message : "Google sign-in could not finish."); }
  }}><LogIn size={16}/>Sign in with Google</button>;
  const activeNote = popup?.kind === "edit" && popup.id ? vault.notes.find(n => n.id === popup.id) : undefined;
  const latestSession = vault.notes.filter(n => n.type === "Session").reduce<Note | undefined>((a, n) => !a || n.updatedAt > a.updatedAt ? n : a, undefined);
  const builderIds = popup?.kind !== "builder" ? undefined : popup.ids ?? (popup.latestSession && latestSession ? continueSelection(vault.notes, latestSession.id) : undefined);
  return <div className="shell">
    {menu && <button className="sidebar-shade" onClick={() => setMenu(false)} aria-label="Close navigation"/>}
    <aside className={"sidebar" + (menu ? " opened" : "")} aria-label="Workspace navigation">
      <button className="brand" onClick={() => navigate("overview")} aria-label="Locked Notes home"><img src="/favicon.svg" width="37" height="37" alt=""/><span>Locked Notes<span className="brand-point">.</span></span></button>
      <div className="side-content"><div className="section-label">Workspace</div>
      <nav className="nav-stack"><button className={nav === "overview" ? "nav-item active" : "nav-item"} onClick={() => navigate("overview")}><LayoutDashboard/>Overview</button>
      <button className={nav === "starred" ? "nav-item active" : "nav-item"} onClick={() => navigate("starred")}><Star/>Starred notes<span className="nav-count">{vault.notes.filter(n => n.starred).length}</span></button>
      <button className="nav-item" disabled={!ready} onClick={() => open({ kind: "builder" })}><Layers3/>Context builder</button>
      <button className="nav-item" disabled={!ready} onClick={() => open({ kind: "handoff" })}><History/>Chat handoff</button></nav>
      <div className="side-rule"/><div className="section-head"><span className="section-label">Collections</span><button className="icon mini" onClick={() => open({ kind: "collection" })} disabled={!ready} aria-label="New collection"><Plus size={16}/></button></div>
      <nav className="nav-stack collections">{vault.collections.map(c => <button key={c.id} className={"nav-item" + (nav === c.id ? " active" : "")} onClick={() => navigate(c.id)}><i className={"colored-dot " + c.color}/><span className="ellipsis">{c.name}</span></button>)}</nav>
      <div className="side-rule"/><div className="section-head"><span className="section-label">Bundles</span><button className="icon mini" onClick={() => open({ kind: "builder" })} disabled={!ready} aria-label="New bundle"><Plus size={16}/></button></div>
      <nav className="nav-stack collections">{(vault.bundles ?? []).map(b => <button key={b.id} className="nav-item" disabled={!ready} onClick={() => open({ kind: "builder", bundleId: b.id })}><Package/><span className="ellipsis">{b.name}</span><span className="nav-count">{b.noteIds.length}</span></button>)}
      {!(vault.bundles ?? []).length && <p className="side-empty">Save a selection in the context builder to reuse it here.</p>}</nav></div>
      <div className="side-bottom"><button className="nav-item guide-btn" onClick={() => open({ kind: "guide" })}><CircleHelp/>Quick guide</button>
      <div className="account-box"><span className="account-avatar">{user ? <UserRound size={20}/> : <LockKeyhole size={19}/>}</span><div><strong>{user ? user.split("@")[0] : "Demo workspace"}</strong><small>{user ? "Personal workspace" : "Sample notes"}</small></div></div></div>
    </aside>
    <div className="main-area">
      <header className="topbar"><div className="breadcrumb"><button className="icon menu-toggle" onClick={() => setMenu(true)} aria-label="Open navigation"><Menu size={22}/></button><PanelLeft className="panel-symbol" size={17}/><span className="crumb-sep"/><span>Workspace</span><ChevronRight size={13}/><strong>{section}</strong></div>
      <div className="top-utils"><span className="private-mark"><LockKeyhole size={14}/>{user ? "Private vault" : "Demo vault"}</span><span className="util-sep"/>{user ? <button className="button signin" onClick={() => open({ kind: "account" })}><UserRound size={15}/>Account</button> : signInLink}</div></header>
      <main><section className="hero"><div className="hero-dots" aria-hidden="true"/><div className="orbital ring-one" aria-hidden="true"/><div className="orbital ring-two" aria-hidden="true"/>
      <div className="hero-art" aria-hidden="true"><img src="/vault-art.webp" alt="" fetchPriority="high"/></div>
      <span className="twinkle t1" aria-hidden="true">✦</span><span className="twinkle t2" aria-hidden="true">✦</span><span className="twinkle t3" aria-hidden="true">✧</span>
      <div className="hero-copy"><div className="hero-label"><Sparkles size={14}/>AI context workspace</div><h1>Your memory <em>vault.</em></h1><p>A home for the notes, preferences, and instructions<br className="desktop-break"/> you bring to every AI conversation.</p>
      <div className="hero-actions"><button className="button primary" onClick={newNote} disabled={!ready}><Plus size={17}/>New note</button><button className="button secondary" disabled={!ready} onClick={() => open({ kind: "builder" })}><Layers3 size={17}/>Build context</button><button className="button secondary" disabled={!ready} onClick={() => open({ kind: "handoff" })}><History size={17}/>Continue a chat</button></div></div></section>
      {user && pendingImport.length > 0 && <div className="import-banner"><div><strong>Bring your demo notes with you</strong><p>Copy {pendingImport.length} new or edited {pendingImport.length === 1 ? "note" : "notes"} from this tab into your private vault.</p></div><div><button className="button ghost" onClick={() => { try { sessionStorage.removeItem(sessionKey + ".handoff"); } catch {} setPendingImport([]); }}>Skip</button><button className="button primary" disabled={busy} onClick={async () => {
        if (await mutate({ kind: "import", notes: pendingImport })) {
          try { sessionStorage.removeItem(sessionKey + ".handoff"); } catch {} setPendingImport([]); notify("Demo notes copied into your private vault.");
        }
      }}>Import notes</button></div></div>}
      {!ready && !loadError && <div className="load-error" role="status">Opening your workspace…</div>}
      {loadError && <div className="load-error" role="alert">Your workspace could not be loaded. Your saved data has not been replaced.<button className="text-link" onClick={load}>Try again</button>{!account && <button className="text-link" onClick={() => { if (window.confirm("Reset the demo in this tab? Any saved demo notes will be removed.")) { try { sessionStorage.removeItem(sessionKey); sessionStorage.removeItem(sessionKey + ".handoff"); void load(); } catch { notify("Browser storage is unavailable."); } } }}>Reset demo</button>}</div>}
      <section className="library" aria-labelledby="library-title"><div className="library-head"><div className="heading-wrap"><h2 id="library-title">{nav === "overview" ? "Note library" : section}</h2><span className="number-pill">{scoped.length}</span></div>
      <div className="search-box"><Search size={16}/><input ref={searchRef} type="search" placeholder="Search notes…" aria-label="Search notes" value={query} onChange={e => setQuery(e.target.value)}/><kbd>{shortcut}</kbd></div></div>
      <div className="toolbar"><div className="filter-tabs" aria-label="Note type">{(["All notes", ...types] as const).map(t => <button key={t} aria-pressed={filter === t} className={filter === t ? "filter on" : "filter"} onClick={() => setFilter(t)}>{t === "All notes" ? t : filterLabels[t]}</button>)}</div>
      <div className="display-tools"><label className="sort"><ArrowDownWideNarrow size={15}/><select aria-label="Sort notes" value={sort} onChange={e => setSort(e.target.value)}><option value="recent">Recent first</option><option value="old">Oldest first</option><option value="az">Title A–Z</option></select><ChevronDown size={12}/></label><span className="tools-divider"/><div className="view-switch"><button className={view === "grid" ? "chosen" : ""} aria-pressed={view === "grid"} title="Grid view" aria-label="Grid view" onClick={() => setView("grid")}><Grid2X2 size={15}/></button><button className={view === "list" ? "chosen" : ""} aria-pressed={view === "list"} title="List view" aria-label="List view" onClick={() => setView("list")}><List size={16}/></button></div></div></div>
      {!ready ? null : visible.length ? <div className={"note-grid" + (view === "list" ? " list-view" : "")}>{visible.map(n => <article className="note-card" key={n.id}>
        <div className="card-top"><button className="tile-button" aria-label={"Open " + n.title} disabled={!ready} onClick={() => open({ kind: "edit", id: n.id })}><Tile icon={n.icon} color={n.color}/></button><button className={"star icon" + (n.starred ? " starred" : "")} disabled={!ready || busy} aria-label={(n.starred ? "Unstar " : "Star ") + n.title} aria-pressed={n.starred} onClick={() => mutate({ kind: "star", id: n.id, starred: !n.starred })}><Star size={17}/></button></div>
        <div className="card-content"><button className="title-button" disabled={!ready} onClick={() => open({ kind: "edit", id: n.id })}><h3>{n.title}</h3></button><p>{n.text}</p><span className={"type-tag " + n.type.toLowerCase()}>{n.type}</span>{countPrivate(n.text) > 0 && <span className="type-tag private-tag"><EyeOff size={11}/>Private details</span>}</div>
        <footer className="card-footer"><span><Folder size={14}/>{vault.collections.find(c => c.id === n.collectionId)?.name}</span><div className="card-actions">{n.type === "Session" && <button aria-label={"Continue " + n.title + " in a new chat"} disabled={!ready} onClick={() => open({ kind: "builder", ids: continueSelection(vault.notes, n.id) })}><History size={14}/> Continue</button>}<button aria-label={"Copy " + n.title} onClick={() => copyNote(n)}>{copiedId === n.id ? <Check size={14}/> : <Copy size={14}/>} {copiedId === n.id ? "Copied" : "Copy"}</button></div></footer>
      </article>)}</div> : <div className="empty-state"><span className="tile violet">{query ? <Search/> : nav === "starred" ? <Star/> : <FileText/>}</span><h3>{query || filter !== "All notes" ? "No matching notes" : nav === "starred" ? "No starred notes yet" : "Your collection is ready"}</h3><p>{query || filter !== "All notes" ? "Try another search or clear your filters." : nav === "starred" ? "Select the star on a note to find it here." : "Add the first note for this collection."}</p>{query || filter !== "All notes" ? <button className="button ghost" onClick={() => { setQuery(""); setFilter("All notes"); }}>Clear filters</button> : nav !== "starred" && <button className="button primary" disabled={!ready} onClick={newNote}><Plus size={16}/>New note</button>}</div>}
      </section></main></div>
    {popup?.kind === "edit" && <Editor key={popup.id || "new"} note={activeNote} initialCollection={currentCollection?.id || vault.collections[0].id} vault={vault} guest={!user} mutate={mutate} busy={busy} onClose={close} notify={notify}/>}
    {popup?.kind === "collection" && <NewCollection mutate={mutate} busy={busy} onClose={close} notify={notify}/>}
    {popup?.kind === "builder" && <Builder vault={vault} initialCollection={currentCollection?.id} initialIds={builderIds} initialBundle={popup.bundleId} mutate={mutate} busy={busy} notify={notify} onClose={close}/>}
    {popup?.kind === "handoff" && <Handoff vault={vault} initialCollection={currentCollection?.id || vault.collections[0].id} guest={!user} mutate={mutate} busy={busy} onClose={close} notify={notify} onSaved={() => open({ kind: "builder", latestSession: true })}/>}
    {popup?.kind === "guide" && <Guide onClose={close}/>}
    {popup?.kind === "account" && <Modal title="Your account" description={user || label} onClose={close}><div className="guide"><p>Your notes are saved in your private workspace. Sign in with the same Google account to access them on another device.</p><p>Export a JSON copy of your vault for portability. This file contains your notes in readable text; keep it private.</p><button className="button secondary" disabled={!ready || busy} onClick={downloadBackup}>Export vault</button></div><div className="modal-foot"><button className="button ghost" disabled={busy} onClick={() => logOut().catch(() => { close(); notify("Sign-out failed. Please try again."); })}><LogOut size={16}/>Sign out</button></div></Modal>}
    {popup?.kind === "manual" && <Modal title="Copy note" description="Select the note text and copy it to your clipboard." onClose={close}><div className="form-body"><textarea aria-label="Note to copy" readOnly rows={7} value={manualText} onFocus={e => e.target.select()} autoFocus/></div></Modal>}
    {message && <div className="toast" role="status"><span>{message}</span><button aria-label="Dismiss message" onClick={() => setMessage("")}><X size={15}/></button></div>}
  </div>;
}
