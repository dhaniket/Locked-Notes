import { connectFirestoreEmulator, getFirestore, collection, doc, deleteDoc, getDocs, limit, orderBy, query, runTransaction } from "firebase/firestore/lite";
import { z } from "zod";
import { app, auth, emulate } from "./firebase";
import { actionSchema, applyAction, changePlanSchema, vaultSchema, emptyVault, type Action, type ChangePlan, type Vault } from "./vault";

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

/** Permanently deletes the signed-in person's vault (notes, collections and saved contexts), disconnects their AI apps
    and deletes their AI activity. */
export async function deleteVault(uid: string) {
  if (!db || auth?.currentUser?.uid !== uid) throw new Error("Please sign in again.");
  for (const app of await listConnections(uid)) await disconnectApp(uid, app.clientId);
  const activity = await getDocs(collection(db, "users", uid, "activity")).catch(quota);
  for (const entry of activity.docs) await deleteDoc(entry.ref).catch(quota);
  await deleteDoc(doc(db, "vaults", uid)).catch(quota);
}

/** An AI app connected through the MCP server (users/{uid}/connections/{clientId}). */
export type Connection = { clientId: string; clientName: string; redirectHost: string; scopes: string[]; createdAt: number; lastUsedAt: number };

export async function listConnections(uid: string): Promise<Connection[]> {
  if (!db || auth?.currentUser?.uid !== uid) throw new Error("Please sign in again.");
  const snapshot = await getDocs(collection(db, "users", uid, "connections")).catch(quota);
  return snapshot.docs.map(d => d.data() as Connection).sort((a, b) => b.lastUsedAt - a.lastUsedAt);
}

/** Disconnects an AI app at once: its tokens stop working. */
export async function disconnectApp(uid: string, clientId: string) {
  if (!db || auth?.currentUser?.uid !== uid) throw new Error("Please sign in again.");
  await deleteDoc(doc(db, "users", uid, "connections", clientId)).catch(quota);
}

/** A change an AI app made through the MCP server (users/{uid}/activity/{id}), kept for 30 days. */
export type Activity = { id: string; at: number; clientName: string; tool: string; summary: string; plan: ChangePlan; undone?: boolean };

/** The newest AI activity first. */
export async function listActivity(uid: string): Promise<Activity[]> {
  if (!db || auth?.currentUser?.uid !== uid) throw new Error("Please sign in again.");
  const snapshot = await getDocs(query(collection(db, "users", uid, "activity"), orderBy("at", "desc"), limit(50))).catch(quota);
  return snapshot.docs.map(d => ({ id: d.id, ...d.data() }) as Activity);
}

/** Undoes one AI change: restores the vault and marks the entry undone in one transaction. */
export async function undoActivity(uid: string, id: string): Promise<Snapshot> {
  if (!db || auth?.currentUser?.uid !== uid) throw new Error("Please sign in again.");
  const vaultRef = doc(db, "vaults", uid), entryRef = doc(db, "users", uid, "activity", id);
  return runTransaction(db, async tx => {
    const [vault, entry] = [await tx.get(vaultRef), await tx.get(entryRef)];
    if (!entry.exists()) throw new Error("This change is no longer in your activity.");
    if (entry.data().undone) throw new Error("This change was already undone.");
    if (!vault.exists()) throw new Error("Your vault is empty, so there's nothing to undo.");
    const current = savedVault.parse(vault.data());
    const next = { version: current.version + 1, data: applyAction(current.data, { kind: "undo", plan: changePlanSchema.parse(entry.data().plan) }) };
    tx.set(vaultRef, next);
    tx.update(entryRef, { undone: true, undoneAt: Date.now() });
    return next;
  }).catch(quota);
}
