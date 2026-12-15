import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownWideNarrow, Check, ChevronDown, CircleHelp, Clock, Copy, EyeOff, FileText, Folder, Grid2X2, History, Layers3, LayoutDashboard, List, LockKeyhole, LogIn, LogOut, Menu, Package, PanelLeftClose, PanelLeftOpen, PenLine, Plug, Plus, Search, Sparkles, Star, UserRound, X } from "lucide-react";
import { actionSchema, applyAction, handoffLimit, countPrivate, typeLabels, emptyVault, mergeVault, parseExport, describeAdded, templatesFor, redactPrivate, exportVault, types, vaultSchema, type Action, type Note, type Vault } from "./lib/vault";
import { Account, ActivityDialog, Builder, CollectionDialog, ConnectApp, Editor, Guide, Handoff } from "./dialogs";
import { Avatar, copyText, Modal, Tile } from "./ui";

import type { User } from "firebase/auth";
import { confirmWithGoogle, finishRedirect, googleSignIn, logOut, removeAccount } from "./lib/firebase";

type Popup = { kind: "edit"; id?: string; template?: string } | { kind: "builder"; ids?: string[]; bundleId?: string } | { kind: "collection"; id?: string } | { kind: "handoff" | "guide" | "account" | "activity" | "manual" | "connect" };
const sessionKey = "locked-notes.demo.v1";
/** A message to show once the page has switched to the guest workspace (after signing out or deleting the account). */
const noticeKey = "locked-notes.notice";
function deleteMessage(error: unknown, vaultGone: boolean) {
  const code = (error as { code?: string })?.code;
  if (vaultGone) return "Your notes were deleted, but your sign-in couldn't be removed. Select Delete permanently again to finish.";
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request" || code === "auth/user-cancelled") return "The Google window was closed. Nothing was deleted.";
  if (code === "auth/user-mismatch") return "That was a different Google account. Choose the account you're signed in with. Nothing was deleted.";
  if (code === "auth/popup-blocked") return "Your browser blocked the Google window. Allow pop-ups for this site and try again. Nothing was deleted.";
  if (error instanceof Error && error.name !== "FirebaseError" && error.message) return error.message + " Nothing was deleted.";
  return "Deletion didn't finish. Nothing was deleted. Please try again.";
}
const navLabels: Record<string,string> = { overview: "Overview", handoffs: "Handoffs" };
const filterLabels = { Preference: "Preferences", Context: "Background", Instruction: "Instructions", Session: "Handoffs" };

export default function Workspace({ account }: { account: User | null }) {
  const [vault, setVault] = useState<Vault>(emptyVault);
  const user = account ? account.displayName || account.email || "Personal account" : null;
  const [version, setVersion] = useState(0);
  const [shortcut, setShortcut] = useState("Ctrl K");
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const popupVersion = useRef(0);
  const [nav, setNav] = useState("overview");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All notes");
  const [sort, setSort] = useState("recent");
  const [view, setView] = useState("grid");
  const [menu, setMenu] = useState(false);
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem("locked-notes.sidebar") === "collapsed"; } catch { return false; } });
  const toggleSidebar = () => setCollapsed(prev => {
    try { localStorage.setItem("locked-notes.sidebar", prev ? "open" : "collapsed"); } catch { /* The choice simply isn't remembered. */ }
    return !prev;
  });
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
    setLoadError(""); setReady(false);
    try {
      if (account) {
        const { accessVault } = await import("./lib/storage");
        let result = await accessVault(account.uid);
        // Everything this tab made as a guest before signing in moves into the account automatically.
        let guest: Vault | null = null;
        try {
          if (sessionStorage.getItem(sessionKey + ".handoff") === "yes") {
            const draft = sessionStorage.getItem(sessionKey);
            if (draft) guest = vaultSchema.parse(JSON.parse(draft));
            else sessionStorage.removeItem(sessionKey + ".handoff");
          }
        } catch { guest = null; }
        if (guest) {
          try {
            const what = describeAdded(mergeVault(result.data, guest).added);
            if (what) result = await accessVault(account.uid, { version: result.version, action: { kind: "merge", data: guest } });
            try { sessionStorage.removeItem(sessionKey); sessionStorage.removeItem(sessionKey + ".handoff"); } catch {}
            if (what) notify("Added " + what + " from this tab to your vault.");
          } catch (error) {
            notify((error instanceof Error ? error.message + " " : "") + "Your guest notes are still in this tab. Reload the page to try again.");
          }
        }
        setVault(result.data); setVersion(result.version);
      }
      else {
        let saved: Vault = emptyVault();
        let s: string | null = null;
        try { s = sessionStorage.getItem(sessionKey); } catch { /* A read-only sample remains usable if browser storage is blocked. */ }
        if (s) saved = vaultSchema.parse(JSON.parse(s));
        setVault(saved);
        try { const notice = sessionStorage.getItem(noticeKey); if (notice) { sessionStorage.removeItem(noticeKey); notify(notice); } } catch {}
      }
      setReady(true);
    } catch (error) {
      const { DailyLimit } = await import("./lib/storage");
      setLoadError(error instanceof DailyLimit ? error.message : "Your workspace could not be loaded. Your saved data has not been replaced."); setReady(false);
    }
  }, [account, notify]);
  useEffect(() => { void finishRedirect().then(message => { if (message) notify(message); }); }, [notify]);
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
        try { sessionStorage.setItem(sessionKey, JSON.stringify(next)); } catch { throw new Error("This tab could not save your change. Sign in to use a private vault."); }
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
  // Handoffs have their own section and don't appear in Overview or collections.
  const handoffs = vault.notes.filter(n => n.type === "Session");
  const onHandoffs = nav === "handoffs";
  const scoped = onHandoffs ? handoffs : vault.notes.filter(n => n.type !== "Session" && (nav === "overview" || n.collectionId === nav));
  const visible = scoped.filter(n => (filter === "All notes" || (filter === "Starred" ? n.starred : n.type === filter)) && (n.title + " " + n.text + " " + typeLabels[n.type] + " " + (vault.collections.find(c => c.id === n.collectionId)?.name || "")).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b) => sort === "az" ? a.title.localeCompare(b.title) : sort === "old" ? a.updatedAt - b.updatedAt : b.updatedAt - a.updatedAt);
  const open = (p: Popup) => { popupVersion.current = version; setMenu(false); setMessage(""); setPopup(p); };
  const navigate = (to: string) => { setNav(to); setQuery(""); setFilter("All notes"); setMenu(false); };
  const starredOnly = filter === "Starred";
  const clearFilters = () => { setQuery(""); setFilter("All notes"); };
  const searching = !!query || (filter !== "All notes" && !starredOnly);
  const close = () => { if (!busy) setPopup(null); };
  const label = user ? "Personal workspace" : "Guest workspace";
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
  /** Delete my data: Google confirms it's you, then the vault is deleted, then the sign-in. The page then shows the guest workspace. */
  async function deleteEverything() {
    if (!account) throw new Error("Please sign in again.");
    let vaultGone = false;
    saving.current = true; setBusy(true);
    try {
      await confirmWithGoogle();
      const { deleteVault } = await import("./lib/storage");
      await deleteVault(account.uid);
      vaultGone = true;
      try { sessionStorage.setItem(noticeKey, "Your account and all your notes were deleted."); } catch {}
      await removeAccount();
    } catch (error) {
      try { sessionStorage.removeItem(noticeKey); } catch {}
      const { DailyLimit } = await import("./lib/storage");
      throw new Error(error instanceof DailyLimit ? error.message : deleteMessage(error, vaultGone));
    } finally { saving.current = false; setBusy(false); }
  }
  // Account > Connected apps (AI apps connected through the MCP server). Stable, so the list loads once per opening.
  const listApps = useCallback(async () => {
    if (!account) return [];
    const { listConnections } = await import("./lib/storage");
    return listConnections(account.uid);
  }, [account]);
  const disconnectApp = useCallback(async (clientId: string) => {
    if (!account) return;
    const { disconnectApp: disconnect } = await import("./lib/storage");
    await disconnect(account.uid, clientId);
  }, [account]);
  // Account > AI activity: changes AI apps made, each with Undo. Stable, so the list loads once per opening.
  const listActivity = useCallback(async () => {
    if (!account) return [];
    const { listActivity: list } = await import("./lib/storage");
    return list(account.uid);
  }, [account]);
  async function undoActivity(id: string) {
    if (!account) throw new Error("Please sign in again.");
    if (saving.current) throw new Error("Another change is still saving. Try again in a moment.");
    saving.current = true; setBusy(true);
    try {
      const { undoActivity: undo } = await import("./lib/storage");
      const result = await undo(account.uid, id);
      setVersion(result.version); setVault(result.data);
    } finally { saving.current = false; setBusy(false); }
  }
  /** Import from file: adds what's new from an Export vault file and returns a summary for the Account dialog. */
  async function importFile(file: File) {
    if (file.size > 4 * 1024 * 1024) throw new Error("This file is too large to be a Locked Notes export.");
    const incoming = parseExport(await file.text());
    const { added, existing } = mergeVault(vault, incoming);
    const what = describeAdded(added);
    const already = existing ? " " + existing + (existing === 1 ? " item was" : " items were") + " already in your vault." : "";
    if (!what) return "Everything in this file is already in your vault.";
    if (!(await mutate({ kind: "merge", data: incoming }))) return null;
    return "Added " + what + "." + already;
  }
  async function signIn() {
    try {
      try { sessionStorage.setItem(sessionKey + ".handoff", "yes"); } catch {}
      await googleSignIn();
    } catch (err) { notify(err instanceof Error ? err.message : "Google sign-in couldn't finish. Please try again."); }
  }
  async function signOutNow() {
    try { sessionStorage.setItem(noticeKey, "Signed out. Your notes are safe in your account; sign in again to see them."); } catch {}
    try { await logOut(); }
    catch { try { sessionStorage.removeItem(noticeKey); } catch {} close(); notify("Sign-out failed. Please try again."); }
  }
  const signInLink = <button className="button signin" onClick={signIn}><LogIn size={16}/><span className="label-long">Sign in with Google</span><span className="label-short">Sign in</span></button>;
  const activeNote = popup?.kind === "edit" && popup.id ? vault.notes.find(n => n.id === popup.id) : undefined;
  const builderIds = popup?.kind === "builder" ? popup.ids : undefined;
  return <div className={"shell" + (collapsed ? " collapsed" : "")}>
    {menu && <button className="sidebar-shade" onClick={() => setMenu(false)} aria-label="Close navigation"/>}
    <aside className={"sidebar" + (menu ? " opened" : "")} aria-label="Workspace navigation">
      <button className="brand" onClick={() => navigate("overview")} aria-label="Locked Notes home"><img src="/favicon.svg" width="37" height="37" alt=""/><span>Locked Notes<span className="brand-point">.</span></span></button>
      <div className="side-content"><div className="section-label">Workspace</div>
      <nav className="nav-stack"><button className={nav === "overview" ? "nav-item active" : "nav-item"} onClick={() => navigate("overview")}><LayoutDashboard/>Overview</button></nav>
      <div className="side-rule"/><div className="section-head"><span className="section-label">Collections</span><button className="icon mini" onClick={() => open({ kind: "collection" })} disabled={!ready} aria-label="New collection"><Plus size={16}/></button></div>
      <nav className="nav-stack collections">{vault.collections.map(c => <button key={c.id} className={"nav-item" + (nav === c.id ? " active" : "")} onClick={() => navigate(c.id)}><i className={"colored-dot " + c.color}/><span className="ellipsis">{c.name}</span></button>)}</nav>
      <div className="side-rule"/><div className="section-head"><span className="section-label">Handoffs</span><button className="icon mini" onClick={() => open({ kind: "handoff" })} disabled={!ready} aria-label="New chat handoff"><Plus size={16}/></button></div>
      <nav className="nav-stack collections"><button className={"nav-item" + (onHandoffs ? " active" : "")} onClick={() => navigate("handoffs")}><History/><span className="ellipsis">All handoffs</span><span className="nav-count">{handoffs.length}</span></button></nav>
      <div className="side-rule"/><div className="section-head"><span className="section-label">Saved contexts</span><button className="icon mini" onClick={() => open({ kind: "builder" })} disabled={!ready} aria-label="Build a new context"><Plus size={16}/></button></div>
      <nav className="nav-stack collections">{(vault.bundles ?? []).map(b => <button key={b.id} className="nav-item" disabled={!ready} onClick={() => open({ kind: "builder", bundleId: b.id })}><Package/><span className="ellipsis">{b.name}</span><span className="nav-count">{b.noteIds.length}</span></button>)}</nav></div>
      <div className="side-bottom"><button className="nav-item guide-btn" onClick={() => open({ kind: "guide" })}><CircleHelp/>Quick guide</button>
      <button className="account-box" onClick={() => { setMenu(false); if (user) open({ kind: "account" }); else void signIn(); }} disabled={!!user && !ready} title={user ? "Your account" : "Sign in with Google"}><span className="account-avatar">{user ? <Avatar photo={account?.photoURL} size={35}/> : <LockKeyhole size={19}/>}</span><div><strong>{user ? user.split("@")[0] : "Guest"}</strong><small>{user ? account?.email || "Personal workspace" : "Sign in to keep your notes"}</small></div></button></div>
    </aside>
    <div className="main-area">
      <header className="topbar"><div className="breadcrumb"><button className="icon menu-toggle" onClick={() => setMenu(true)} aria-label="Open navigation"><Menu size={22}/></button><button className="icon panel-toggle" onClick={toggleSidebar} aria-label={collapsed ? "Show sidebar" : "Hide sidebar"} aria-expanded={!collapsed} title={collapsed ? "Show sidebar" : "Hide sidebar"}>{collapsed ? <PanelLeftOpen size={18}/> : <PanelLeftClose size={18}/>}</button><span className="crumb-sep"/><strong>{section}</strong></div>
      <div className="top-utils"><button className="button signin connect-btn" onClick={() => open({ kind: "connect" })} aria-label="Connect AI app" title="Connect Locked Notes to an AI app"><Plug size={15}/><span>Connect AI app</span></button><span className="private-mark"><LockKeyhole size={14}/>{user ? "Private vault" : "Guest vault"}</span><span className="util-sep"/>{user ? <button className="button signin" onClick={() => open({ kind: "account" })}><span className="top-avatar"><Avatar photo={account?.photoURL} size={22}/></span>Account</button> : signInLink}</div></header>
      <main>{nav === "overview" && <section className="hero"><div className="hero-dots" aria-hidden="true"/><div className="orbital ring-one" aria-hidden="true"/><div className="orbital ring-two" aria-hidden="true"/>
      <div className="hero-art" aria-hidden="true"><img src="/vault-art.webp" alt="" fetchPriority="high"/></div>
      <span className="twinkle t1" aria-hidden="true">✦</span><span className="twinkle t2" aria-hidden="true">✦</span><span className="twinkle t3" aria-hidden="true">✧</span>
      <div className="hero-copy"><div className="hero-label"><Sparkles size={14}/>AI context workspace</div><h1>Your memory <em>vault.</em></h1><p>A home for the notes, preferences, and instructions<br className="desktop-break"/> you bring to every AI conversation.</p>
      <div className="hero-actions"><button className="button primary" onClick={newNote} disabled={!ready}><Plus size={17}/>New note</button><button className="button secondary" disabled={!ready} onClick={() => open({ kind: "builder" })}><Layers3 size={17}/>Build context</button></div>
      <div className="hero-handoff"><p>Chat in Claude or ChatGPT getting too long? Save where you left off and move to a fresh chat using Chat handoff.</p>
      <button className="button secondary" disabled={!ready} onClick={() => open({ kind: "handoff" })}><History size={17}/>Chat handoff</button></div></div></section>}
      {!ready && !loadError && <div className="load-error" role="status">Opening your workspace…</div>}
      {loadError && <div className="load-error" role="alert">{loadError}<button className="text-link" onClick={load}>Try again</button>{!account && <button className="text-link" onClick={() => { if (window.confirm("Start over in this tab? Notes you saved here as a guest will be removed.")) { try { sessionStorage.removeItem(sessionKey); sessionStorage.removeItem(sessionKey + ".handoff"); void load(); } catch { notify("Browser storage is unavailable."); } } }}>Start over</button>}</div>}
      <section className="library" aria-labelledby="library-title"><div className="library-head"><div className="heading-wrap"><h2 id="library-title">{nav === "overview" ? "Note library" : section}</h2><span className="number-pill">{scoped.length}</span>{currentCollection && <button className="icon mini head-edit" disabled={!ready} onClick={() => open({ kind: "collection", id: currentCollection.id })} aria-label="Edit collection" title="Edit collection"><PenLine size={15}/></button>}{onHandoffs ? <button className="button primary head-new" onClick={() => open({ kind: "handoff" })} disabled={!ready}><History size={16}/>Chat handoff</button> : nav !== "overview" && <button className="button primary head-new" onClick={newNote} disabled={!ready}><Plus size={16}/>New note</button>}</div>
      <div className="search-box"><Search size={16}/><input ref={searchRef} type="search" placeholder="Search notes…" aria-label="Search notes" value={query} onChange={e => setQuery(e.target.value)}/><kbd>{shortcut}</kbd></div></div>
      <div className="toolbar">{onHandoffs ? <span/> : <div className="filter-tabs" aria-label="Note type">{(["All notes", ...types.filter(t => t !== "Session")] as const).map(t => <button key={t} aria-pressed={filter === t} className={filter === t ? "filter on" : "filter"} onClick={() => setFilter(t)}>{t === "All notes" ? t : filterLabels[t]}</button>)}<span className="tools-divider"/><button aria-pressed={starredOnly} className={"filter star-filter" + (starredOnly ? " on" : "")} onClick={() => setFilter("Starred")}><Star size={13}/>Starred<span className="filter-count">{scoped.filter(n => n.starred).length}</span></button></div>}
      <div className="display-tools"><label className="sort"><ArrowDownWideNarrow size={15}/><select aria-label="Sort notes" value={sort} onChange={e => setSort(e.target.value)}><option value="recent">Recent first</option><option value="old">Oldest first</option><option value="az">Title A–Z</option></select><ChevronDown size={12}/></label><span className="tools-divider"/><div className="view-switch"><button className={view === "grid" ? "chosen" : ""} aria-pressed={view === "grid"} title="Grid view" aria-label="Grid view" onClick={() => setView("grid")}><Grid2X2 size={15}/></button><button className={view === "list" ? "chosen" : ""} aria-pressed={view === "list"} title="List view" aria-label="List view" onClick={() => setView("list")}><List size={16}/></button></div></div></div>
      {!ready ? null : visible.length ? <div className={"note-grid" + (view === "list" ? " list-view" : "")}>{visible.map(n => <article className="note-card" key={n.id}>
        <div className="card-top"><button className="tile-button" aria-label={"Open " + n.title} disabled={!ready} onClick={() => open({ kind: "edit", id: n.id })}><Tile icon={n.icon} color={n.color}/></button><div className="card-tools"><button className="icon card-edit" disabled={!ready} aria-label={"Edit " + n.title} title="Edit note" onClick={() => open({ kind: "edit", id: n.id })}><PenLine size={16}/></button><button className={"star icon" + (n.starred ? " starred" : "")} disabled={!ready || busy} aria-label={(n.starred ? "Unstar " : "Star ") + n.title} aria-pressed={n.starred} onClick={() => mutate({ kind: "star", id: n.id, starred: !n.starred })}><Star size={17}/></button></div></div>
        <div className="card-content"><button className="title-button" disabled={!ready} onClick={() => open({ kind: "edit", id: n.id })}><h3>{n.title}</h3></button><p>{n.text}</p>{n.type !== "Session" && <span className={"type-tag " + n.type.toLowerCase()}>{typeLabels[n.type]}</span>}{countPrivate(n.text) > 0 && <span className="type-tag private-tag"><EyeOff size={11}/>Private details</span>}</div>
        <footer className="card-footer"><span>{n.type === "Session" ? <><Clock size={14}/>{new Date(n.updatedAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</> : <><Folder size={14}/>{vault.collections.find(c => c.id === n.collectionId)?.name}</>}</span><div className="card-actions"><button aria-label={"Build context with " + n.title} disabled={!ready} onClick={() => open({ kind: "builder", ids: [n.id] })}><Layers3 size={14}/> Build context</button><button aria-label={"Copy " + n.title} onClick={() => copyNote(n)}>{copiedId === n.id ? <Check size={14}/> : <Copy size={14}/>} {copiedId === n.id ? "Copied" : "Copy"}</button></div></footer>
      </article>)}</div> : onHandoffs && !query ? <div className="empty-state"><span className="tile blue"><History/></span><h3>No handoffs yet</h3><p>When a chat gets too long, save where it left off with Chat handoff. Your {handoffLimit} latest handoffs are kept here.</p><button className="button primary" disabled={!ready} onClick={() => open({ kind: "handoff" })}><History size={16}/>Chat handoff</button></div> : <div className="empty-state"><span className="tile violet">{query ? <Search/> : starredOnly && !searching ? <Star/> : <FileText/>}</span><h3>{searching ? "No matching notes" : starredOnly ? "No starred notes here yet" : nav === "overview" ? "Start your AI memory" : "Your collection is ready"}</h3><p>{searching ? "Try another search or clear your filters." : starredOnly ? "Select the star on a note to mark it as one of your usual notes." : "Write your first note, or start from a template."}</p>{!searching && !starredOnly && <div className="template-chips">{templatesFor(currentCollection?.id, vault.collections).map(t => <button key={t.key} className="template-chip" disabled={!ready} onClick={() => open({ kind: "edit", template: t.key })}>{t.label}</button>)}</div>}{searching || starredOnly ? <button className="button ghost" onClick={clearFilters}>{searching ? "Clear filters" : "Show all notes"}</button> : <button className="button primary" disabled={!ready} onClick={newNote}><Plus size={16}/>New note</button>}</div>}
      </section></main></div>
    {popup?.kind === "edit" && <Editor key={popup.id || "new"} note={activeNote} template={popup.template} initialCollection={currentCollection?.id || vault.collections[0].id} scope={currentCollection?.id} vault={vault} guest={!user} mutate={mutate} busy={busy} onClose={close} notify={notify}/>}
    {popup?.kind === "collection" && <CollectionDialog key={popup.id || "new"} collection={vault.collections.find(c => c.id === popup.id)} vault={vault} mutate={mutate} busy={busy} onClose={close} onDeleted={() => { setPopup(null); navigate("overview"); }} notify={notify}/>}
    {popup?.kind === "builder" && <Builder vault={vault} initialCollection={currentCollection?.id} initialIds={builderIds} initialBundle={popup.bundleId} mutate={mutate} busy={busy} guest={!user} notify={notify} onClose={close}/>}
    {popup?.kind === "handoff" && <Handoff vault={vault} guest={!user} mutate={mutate} busy={busy} onClose={close} notify={notify} onSaved={() => { setPopup(null); navigate("handoffs"); }}/>}
    {popup?.kind === "guide" && <Guide onClose={close}/>}
    {popup?.kind === "connect" && <ConnectApp signedIn={!!user} onBuild={() => open({ kind: "builder" })} onClose={close}/>}
    {popup?.kind === "account" && <Account name={user || label} email={account?.email} photo={account?.photoURL} ready={ready} busy={busy} onExport={downloadBackup} onSignOut={signOutNow} listApps={listApps} disconnectApp={disconnectApp} onActivity={() => setPopup({ kind: "activity" })} onImport={importFile} onDelete={deleteEverything} onClose={close}/>}
    {popup?.kind === "activity" && <ActivityDialog listActivity={listActivity} undo={undoActivity} busy={busy} onBack={() => setPopup({ kind: "account" })} onClose={close}/>}
    {popup?.kind === "manual" && <Modal title="Copy note" description="Select the note text and copy it to your clipboard." onClose={close}><div className="form-body"><textarea aria-label="Note to copy" readOnly rows={7} value={manualText} onFocus={e => e.target.select()} autoFocus/></div></Modal>}
    {message && <div className="toast" role="status"><span>{message}</span><button aria-label="Dismiss message" onClick={() => setMessage("")}><X size={15}/></button></div>}
  </div>;
}
