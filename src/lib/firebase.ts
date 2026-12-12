import { initializeApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { connectAuthEmulator, deleteUser, getAuth, GoogleAuthProvider, reauthenticateWithPopup, signInWithPopup, signOut } from "firebase/auth";

const env = import.meta.env;
export const emulate = env.DEV && env.VITE_USE_FIREBASE_EMULATORS === "true";
const config = emulate ? {
  apiKey: "local-demo-key", authDomain: "demo-locked-notes.firebaseapp.com",
  projectId: "demo-locked-notes", appId: "local-demo-app"
} : {
  apiKey: env.VITE_FIREBASE_API_KEY, authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID, appId: env.VITE_FIREBASE_APP_ID
};

export const app = Object.values(config).every(Boolean) ? initializeApp(config) : null;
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

export async function googleSignIn() {
  if (!auth) throw new Error("Google sign-in isn't set up on this copy of the site yet. Add Firebase settings to .env.local; see README.md.");
  await signInWithPopup(auth, new GoogleAuthProvider());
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
