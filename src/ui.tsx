import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { BookOpen, CodeXml, FileText, History, Layers3, ListChecks, PenLine, Sparkles, UserRound, X } from "lucide-react";
import type { Note } from "./lib/vault";
import { analyticsAvailable, setConsent, useConsent } from "./lib/analytics";
export const noteIcons = { pen: PenLine, layers: Layers3, book: BookOpen, code: CodeXml, user: UserRound, list: ListChecks, spark: Sparkles, file: FileText, history: History };

/** The Google profile picture, or a person icon if there is none or it doesn't load. */
export function Avatar({ photo, size }: { photo?: string | null; size: number }) {
  const [failed, setFailed] = useState(false);
  if (photo && !failed) return <img className="avatar-photo" src={photo} alt="" width={size} height={size} referrerPolicy="no-referrer" onError={() => setFailed(true)}/>;
  return <UserRound size={Math.round(size * 0.57)}/>;
}

export function Tile({ icon, color, small = false }: { icon: Note["icon"]; color: string; small?: boolean }) {
  const Icon = noteIcons[icon];
  return <span className={"tile " + color + (small ? " small" : "")}><Icon size={small ? 17 : 22} strokeWidth={1.8}/></span>;
}
/** Open dialogs, newest last: only the top one reacts to Esc and shows action errors when dialogs are stacked. */
const openDialogs: HTMLDialogElement[] = [];
export function Modal({ title, description, onClose, wide, headerAction, children }: { title: string; description?: string; onClose: () => void; wide?: boolean; headerAction?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [error, setError] = useState("");
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const update = (event: Event) => { if (ref.current && openDialogs.at(-1) === ref.current) setError((event as CustomEvent<string>).detail); };
    window.addEventListener("vault-action-error", update);
    return () => window.removeEventListener("vault-action-error", update);
  }, []);
  useEffect(() => {
    const dialog = ref.current;
    const active = document.activeElement as HTMLElement | null;
    dialog?.showModal();
    if (dialog) openDialogs.push(dialog);
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    let leaving = false;
    // Handle Esc for the whole page: focus can leave the dialog (e.g. when a focused button disappears),
    // and the browser force-closes a dialog after repeated Esc presses it handles itself.
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.isComposing && openDialogs.at(-1) === dialog) { e.preventDefault(); e.stopPropagation(); closeRef.current(); } };
    // Safety net: the dialog only closes when React removes it, so reopen it if the browser closed it anyway.
    const reopen = () => { if (!leaving && dialog && !dialog.open) dialog.showModal(); };
    document.addEventListener("keydown", onKey, true);
    dialog?.addEventListener("close", reopen);
    return () => {
      leaving = true;
      if (dialog && openDialogs.includes(dialog)) openDialogs.splice(openDialogs.indexOf(dialog), 1);
      document.removeEventListener("keydown", onKey, true);
      dialog?.removeEventListener("close", reopen);
      dialog?.close();
      document.body.style.overflow = before;
      active?.focus();
    };
  }, []);
  return <dialog ref={ref} className={"modal" + (wide ? " wide" : "")} aria-labelledby={titleId} onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => { if (e.target === e.currentTarget) {const r=e.currentTarget.getBoundingClientRect(); if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) onClose();} }}>
    <header className="modal-head"><div><h2 id={titleId}>{title}</h2>{description && <p>{description}</p>}</div><div className="modal-head-actions">{headerAction}<button type="button" className="icon close" aria-label="Close dialog" onClick={onClose}><X size={19}/></button></div></header>
    {error && <div className="dialog-error" role="alert">{error}</div>}
    {children}
  </dialog>;
}
export async function copyText(value: string) {
  try { await navigator.clipboard.writeText(value); return true; } catch {
    const el = document.createElement("textarea");
    el.value = value;
    el.style.position = "fixed";
    el.style.opacity = "0";
    (document.querySelector("dialog[open]") || document.body).appendChild(el);
    el.select();
    try { return document.execCommand("copy"); } catch { return false; } finally { el.remove(); }
  }
}
export function downloadText(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Asks once whether to allow usage stats; nothing is tracked until the person selects Allow. Change it later in Account. */
export function StatsBanner() {
  const consent = useConsent();
  if (!analyticsAvailable || consent) return null;
  return <section className="stats-banner" aria-label="Usage stats">
    <p>Allow anonymous usage stats to help improve Locked Notes? Only page visits are counted, never your notes.</p>
    <div><button className="button ghost" onClick={() => setConsent("no")}>No thanks</button><button className="button primary" onClick={() => setConsent("yes")}>Allow</button></div>
  </section>;
}
