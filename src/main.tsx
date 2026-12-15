import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth } from "./lib/firebase";
import Workspace from "./workspace";
import Connect from "./connect";
import { resumeAnalytics } from "./lib/analytics";
import { StatsBanner } from "./ui";
import "./globals.css";

function App() {
  const [account, setAccount] = useState<User | null | undefined>(auth ? undefined : null);
  const [authError, setAuthError] = useState(false);
  useEffect(() => {
    if (auth) return onAuthStateChanged(auth, setAccount, () => setAuthError(true));
  }, []);
  if (authError) return <main role="alert">Sign-in could not start. Check the Firebase configuration and reload.</main>;
  if (account === undefined) return <main role="status">Opening Locked Notes…</main>;
  // An AI app connecting through the MCP server sends the person here to sign in and approve.
  if (location.pathname === "/connect") return <Connect account={account}/>;
  return <><Workspace key={account?.uid ?? "guest"} account={account}/><StatsBanner/></>;
}

resumeAnalytics();
createRoot(document.getElementById("root")!).render(<App/>);
