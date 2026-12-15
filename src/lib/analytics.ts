import { useSyncExternalStore } from "react";
import { app, emulate } from "./firebase";

/** Usage stats (Google Analytics): loaded only after the person selects Allow, and only when a measurement ID is set.
    Sends page views without query strings; never note content. */
const measurementId: string | undefined = import.meta.env.VITE_FIREBASE_MEASUREMENT_ID;
export const analyticsAvailable = !!app && !emulate && !!measurementId;

export type Consent = "yes" | "no" | null;
const consentKey = "locked-notes.analytics";
const listeners = new Set<() => void>();

function readConsent(): Consent {
  try { const v = localStorage.getItem(consentKey); return v === "yes" || v === "no" ? v : null; } catch { return null; }
}
let consent: Consent = readConsent();

let started: Promise<void> | null = null;
/** Turns collection on or off once Analytics has loaded. */
let collect: ((on: boolean) => void) | null = null;

function start() {
  if (!analyticsAvailable || started) return;
  started = (async () => {
    const { isSupported, initializeAnalytics, setAnalyticsCollectionEnabled } = await import("firebase/analytics");
    if (!(await isSupported())) return;
    // page_location without ?query or #hash, so one-time values such as /connect?request=… never leave the browser.
    const analytics = initializeAnalytics(app!, { config: {
      page_location: location.origin + location.pathname,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    } });
    collect = on => setAnalyticsCollectionEnabled(analytics, on);
    collect(consent === "yes"); // the choice may have changed while Analytics loaded
  })().catch(() => { started = null; });
}

/** Removes Google Analytics cookies (_ga, _ga_<id>) after someone turns usage stats off. */
function clearCookies() {
  const host = location.hostname;
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0].trim();
    if (!name.startsWith("_ga")) continue;
    for (const domain of ["", "; domain=" + host, "; domain=." + host]) document.cookie = `${name}=; max-age=0; path=/${domain}`;
  }
}

/** Saves the person's choice and starts or stops usage stats to match. */
export function setConsent(value: "yes" | "no") {
  consent = value;
  try { localStorage.setItem(consentKey, value); } catch { /* The choice applies to this visit only. */ }
  if (value === "yes") { if (collect) collect(true); else start(); }
  else { collect?.(false); clearCookies(); }
  listeners.forEach(fn => fn());
}

/** Call once at startup: resumes usage stats if the person already allowed them. */
export function resumeAnalytics() { if (consent === "yes") start(); }

/** The current choice, kept in step between the banner and Account. */
export function useConsent(): Consent {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, () => consent);
}
