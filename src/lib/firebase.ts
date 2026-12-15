import { initializeApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { connectAuthEmulator, deleteUser, getAuth, getRedirectResult, GoogleAuthProvider, reauthenticateWithPopup, signInWithPopup, signInWithRedirect, signOut } from "firebase/auth";

const env = import.meta.env;
/** Local emulators: VITE_USE_FIREBASE_EMULATORS=true, or npm run dev:emulators. */
export const emulate = env.DEV && (env.VITE_USE_FIREBASE_EMULATORS === "true" || env.MODE === "emulators");
/** The MCP server, which AI apps connect through (the /connect page approves a connection there). */
export const mcpServerUrl: string = env.VITE_MCP_SERVER_URL || (emulate ? "http://127.0.0.1:8787" : "");
const config = emulate ? {
  apiKey: "local-demo-key", authDomain: "demo-locked-notes.firebaseapp.com",
  projectId: "demo-locked-notes", appId: "local-demo-app"
} : {
  apiKey: env.VITE_FIREBASE_API_KEY, authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID, appId: env.VITE_FIREBASE_APP_ID
};

// measurementId is optional: it only turns on usage stats (src/lib/analytics.ts), and only after the person allows them.
export const app = Object.values(config).every(Boolean) ? initializeApp(!emulate && env.VITE_FIREBASE_MEASUREMENT_ID ? { ...config, measurementId: env.VITE_FIREBASE_MEASUREMENT_ID } : config) : null;
export const auth = app && getAuth(app);
// App Check: every Firestore request carries proof (invisible reCAPTCHA Enterprise / Fraud Defense) that it comes from this website, so scripts
// that copy the public config can't use up the daily quota. Turned on in the Firebase console once metrics look right.
if (app && !emulate && env.VITE_RECAPTCHA_SITE_KEY) {
  // On localhost, use a debug token instead of reCAPTCHA; register it under App Check > Manage debug tokens.
  if (env.DEV) (self as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string | boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN = env.VITE_APPCHECK_DEBUG_TOKEN || true;
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(env.VITE_RECAPTCHA_SITE_KEY), isTokenAutoRefreshEnabled: true });
}
if (emulate && auth) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
}

const redirectKey = "locked-notes.redirect";
const cancelled = new Set(["auth/popup-closed-by-user", "auth/cancelled-popup-request", "auth/user-cancelled"]);
function signInMessage(code: string | undefined) {
  if (code === "auth/network-request-failed") return "You seem to be offline. Check your connection and try again.";
  if (code === "auth/too-many-requests") return "Too many sign-in attempts. Wait a minute and try again.";
  if (code === "auth/unauthorized-domain") return "Google sign-in isn't allowed on this web address.";
  return "Google sign-in couldn't finish. Please try again.";
}

/** Signs in with a Google pop-up. Where pop-ups are blocked or unsupported (some phone and in-app browsers),
    it opens Google in the same tab instead. Closing the Google window is not an error. */
export async function googleSignIn() {
  if (!auth) throw new Error("Google sign-in isn't set up on this copy of the site yet. Add Firebase settings to .env.local; see README.md.");
  try { await signInWithPopup(auth, new GoogleAuthProvider()); }
  catch (error) {
    const code = (error as { code?: string })?.code;
    if (code && cancelled.has(code)) return;
    if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") {
      try { sessionStorage.setItem(redirectKey, "yes"); } catch {}
      await signInWithRedirect(auth, new GoogleAuthProvider());
      return;
    }
    throw new Error(signInMessage(code));
  }
}

/** After a same-tab sign-in, returns a message if it failed. Only asks Firebase when a redirect was started here. */
export async function finishRedirect(): Promise<string | null> {
  try { if (!auth || sessionStorage.getItem(redirectKey) !== "yes") return null; sessionStorage.removeItem(redirectKey); } catch { return null; }
  try { await getRedirectResult(auth); return null; }
  catch (error) {
    const code = (error as { code?: string })?.code;
    return code && cancelled.has(code) ? null : signInMessage(code);
  }
}

export async function logOut() {
  if (auth) await signOut(auth);
}

/** Google confirms it's really this person; Firebase only deletes an account after a recent sign-in. */
export async function confirmWithGoogle() {
  if (!auth?.currentUser) throw new Error("Please sign in again.");
  await reauthenticateWithPopup(auth.currentUser, new GoogleAuthProvider());
}

/** Removes the person's Locked Notes sign-in. Delete their vault first. */
export async function removeAccount() {
  if (!auth?.currentUser) throw new Error("Please sign in again.");
  await deleteUser(auth.currentUser);
}
