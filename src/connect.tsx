import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { Check, EyeOff, LockKeyhole, LogIn, PenLine, ShieldCheck } from "lucide-react";
import { auth, googleSignIn, logOut, mcpServerUrl } from "./lib/firebase";

/** Asked by the MCP server: which AI app wants to connect, and the permissions it requested. */
type Request = { clientName: string; redirectHost: string; scopes: string[] };

const failed = "Something went wrong. Start connecting again from your AI app.";

/** /connect?request=…: an AI app (Claude, ChatGPT…) asks to use this person's vault. They sign in and choose permissions;
    the answer goes to the MCP server, which sends the browser back to the app. */
export default function Connect({ account }: { account: User | null }) {
  const requestId = new URLSearchParams(location.search).get("request") ?? "";
  const [request, setRequest] = useState<Request | null>(null);
  const [error, setError] = useState("");
  const [write, setWrite] = useState(true);
  const [reveal, setReveal] = useState(false);
  const [working, setWorking] = useState(false);
  const [done, setDone] = useState("");

  useEffect(() => {
    if (!mcpServerUrl) { setError("Connecting AI apps isn't set up on this copy of the site yet."); return; }
    if (!requestId) { setError("This link is missing its connection request. Start connecting again from your AI app."); return; }
    fetch(mcpServerUrl + "/oauth/request/" + encodeURIComponent(requestId))
      .then(async res => { const data = await res.json(); if (!res.ok) throw new Error(data.error || failed); setRequest(data); })
      .catch(err => setError(err instanceof Error && err.message !== "Failed to fetch" ? err.message : "The Locked Notes server can't be reached. Please try again later."));
  }, [requestId]);

  async function answer(approve: boolean) {
    if (!auth?.currentUser) return;
    setWorking(true); setError("");
    try {
      const idToken = await auth.currentUser.getIdToken();
      const scopes = [...(write ? ["notes:write"] : []), ...(reveal ? ["private:read"] : [])];
      const res = await fetch(mcpServerUrl + "/oauth/approve", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + idToken }, body: JSON.stringify({ request: requestId, approve, scopes }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || failed);
      setDone(approve ? "Connected. Returning you to " + request?.clientName + "…" : "Cancelled. Returning you to " + request?.clientName + "…");
      location.assign(data.redirect);
    } catch (err) { setError(err instanceof Error ? err.message : failed); setWorking(false); }
  }

  async function signIn() {
    setError("");
    try { await googleSignIn(); } catch (err) { setError(err instanceof Error ? err.message : "Google sign-in couldn't finish. Please try again."); }
  }

  const name = request?.clientName ?? "An AI app";
  return <main className="connect-page">
    <section className="connect-card" aria-labelledby="connect-title">
      <div className="connect-brand"><img src="/favicon.svg" width="34" height="34" alt=""/><span>Locked Notes<span className="brand-point">.</span></span></div>
      {!request && !error && <p role="status" className="connect-muted">Loading…</p>}
      {error && !request && <><h1 id="connect-title">Can't connect</h1><p className="connect-error" role="alert">{error}</p></>}
      {request && <>
        <h1 id="connect-title">Connect {name} to your vault</h1>
        <p className="connect-muted"><strong>{name}</strong> (returning to <strong>{request.redirectHost}</strong>) wants to use your Locked Notes in its chats. Only allow apps you trust.</p>
        {done ? <p className="connect-done" role="status"><Check size={16}/>{done}</p> : !account ? <>
          <p>Sign in with the Google account that has your notes.</p>
          <button className="button primary connect-wide" onClick={signIn}><LogIn size={16}/>Sign in with Google</button>
        </> : <>
          <p className="connect-who">Signed in as <strong>{account.email || account.displayName}</strong> · <button className="text-link" disabled={working} onClick={() => void logOut()}>Not you?</button></p>
          <fieldset className="connect-perms" disabled={working}>
            <legend>{name} will be able to:</legend>
            <label className="perm locked"><input type="checkbox" checked disabled/><span><ShieldCheck size={16}/><span><strong>Read your notes, saved contexts and handoffs</strong><small>Private details stay hidden as placeholders such as [PRIVATE].</small></span></span></label>
            <label className="perm"><input type="checkbox" checked={write} onChange={e => setWrite(e.target.checked)}/><span><PenLine size={16}/><span><strong>Create and edit notes</strong><small>For example, save a chat handoff or a new preference. It can't delete anything.</small></span></span></label>
            <label className={"perm" + (reveal ? " warn" : "")}><input type="checkbox" checked={reveal} onChange={e => setReveal(e.target.checked)}/><span><EyeOff size={16}/><span><strong>See private details</strong><small>Off unless you need it: lets the app see the real values you marked private, only when it asks for them.</small></span></span></label>
          </fieldset>
          {error && <p className="connect-error" role="alert">{error}</p>}
          <div className="connect-actions"><button className="button ghost" disabled={working} onClick={() => void answer(false)}>Cancel</button><button className="button primary" disabled={working} onClick={() => void answer(true)}>{working ? "Connecting…" : "Allow access"}</button></div>
        </>}
        <p className="connect-foot"><LockKeyhole size={14}/>You can disconnect it any time in Account → Connected apps.</p>
      </>}
    </section>
  </main>;
}
