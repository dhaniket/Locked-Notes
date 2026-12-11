import { useEffect, useRef, useState, type ReactNode } from "react";
import { BookOpen, CodeXml, FileText, History, Layers3, ListChecks, PenLine, Sparkles, UserRound, X } from "lucide-react";
import type { Note } from "./lib/vault";
export const noteIcons = { pen: PenLine, layers: Layers3, book: BookOpen, code: CodeXml, user: UserRound, list: ListChecks, spark: Sparkles, file: FileText, history: History };

export function Tile({ icon, color, small = false }: { icon: Note["icon"]; color: string; small?: boolean }) {
  const Icon = noteIcons[icon];
  return <span className={"tile " + color + (small ? " small" : "")}><Icon size={small ? 17 : 22} strokeWidth={1.8}/></span>;
}
export function Modal({ title, description, onClose, wide, children }: { title: string; description?: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const update = (event: Event) => setError((event as CustomEvent<string>).detail);
    window.addEventListener("vault-action-error", update);
    return () => window.removeEventListener("vault-action-error", update);
  }, []);
  useEffect(() => {
    const dialog = ref.current;
    const active = document.activeElement as HTMLElement | null;
    dialog?.showModal();
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      dialog?.close();
      document.body.style.overflow = before;
      active?.focus();
    };
  }, []);
  return <dialog ref={ref} className={"modal" + (wide ? " wide" : "")} aria-labelledby="dialog-title" onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => { if (e.target === e.currentTarget) {const r=e.currentTarget.getBoundingClientRect(); if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) onClose();} }}>
    <header className="modal-head"><div><h2 id="dialog-title">{title}</h2>{description && <p>{description}</p>}</div><button type="button" className="icon close" aria-label="Close dialog" onClick={onClose}><X size={19}/></button></header>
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
