import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, GoogleAuthProvider, signInWithPopup, signOut } from "firebase/auth";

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
