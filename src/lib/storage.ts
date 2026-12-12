import { connectFirestoreEmulator, getFirestore, doc, deleteDoc, runTransaction } from "firebase/firestore/lite";
import { z } from "zod";
import { app, auth, emulate } from "./firebase";
import { actionSchema, applyAction, vaultSchema, emptyVault, type Action, type Vault } from "./vault";

const db = app && getFirestore(app);
if (emulate && db) connectFirestoreEmulator(db, "127.0.0.1", 8080);

const savedVault = z.object({
  version: z.number().int().positive(),
  data: vaultSchema
});
export class StaleVault extends Error {}
/** Firestore's free daily quota is used up; it resets every day (midnight US Pacific time). */
export class DailyLimit extends Error {}
const dailyLimitMessage = "Locked Notes has reached its free daily limit, so your vault can't be opened or saved right now. Your notes are safe. Please come back tomorrow.";
export type Snapshot = { version: number; data: Vault };
const quota = (error: unknown): never => {
  if ((error as { code?: string })?.code === "resource-exhausted") throw new DailyLimit(dailyLimitMessage);
  throw error;
};

export async function accessVault(uid: string, change?: { version: number; action: Action }): Promise<Snapshot> {
  if (!db || auth?.currentUser?.uid !== uid) throw new Error("Please sign in again to open your vault.");
  const ref = doc(db, "vaults", uid);
  return runTransaction(db, async tx => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) {
      if (change) throw new StaleVault("Your vault has changed. Review the latest notes.");
      const first = { version: 1, data: emptyVault() };
      tx.set(ref, first);
      return first;
    }
    const current = savedVault.parse(snapshot.data());
    if (!change) return current;
    if (current.version !== change.version) throw new StaleVault("Your vault changed in another tab. Review the latest notes and try again.");
    const next = { version: current.version + 1, data: applyAction(current.data, actionSchema.parse(change.action)) };
    if (new TextEncoder().encode(JSON.stringify(next)).length > 768 * 1024) {
      throw new Error("This vault is full. Shorten or remove a note, or reset an edited saved context, before saving.");
    }
    tx.set(ref, next);
    return next;
  }).catch(quota);
}

/** Permanently deletes the signed-in person's vault (notes, collections and saved contexts). */
export async function deleteVault(uid: string) {
  if (!db || auth?.currentUser?.uid !== uid) throw new Error("Please sign in again.");
  await deleteDoc(doc(db, "vaults", uid)).catch(quota);
}
