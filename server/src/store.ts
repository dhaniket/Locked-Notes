// Reads and changes a person's vault in Firestore (vaults/{uid}), the same document the website uses.
// The Admin SDK skips the security rules, so every function here takes the signed-in person's uid and touches
// only that document. Writes use the website's rules: applyAction from the shared core, version + 1, 768 KiB cap.
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { applyAction, emptyVault, vaultSchema, type Action, type Vault } from "../../src/lib/vault.ts";

export type Snapshot = { version: number; data: Vault };
const maxBytes = 768 * 1024;
let db: Firestore | undefined;

/** The Firestore Admin client (emulator when FIRESTORE_EMULATOR_HOST is set). */
export function firestore() {
  db ??= getFirestore(getApps()[0] ?? initializeApp({ projectId: process.env.GCLOUD_PROJECT }));
  return db;
}

function vaultRef(uid: string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw new Error("Invalid user.");
  return firestore().collection("vaults").doc(uid);
}

function parse(raw: unknown): Snapshot {
  const { version, data } = (raw ?? {}) as { version?: unknown; data?: unknown };
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) throw new Error("This vault's data is damaged.");
  return { version, data: vaultSchema.parse(data) };
}

/** The person's vault. Someone who has never opened the website gets an empty one (version 0, not saved). */
export async function readVault(uid: string): Promise<Snapshot> {
  const snapshot = await vaultRef(uid).get();
  return snapshot.exists ? parse(snapshot.data()) : { version: 0, data: emptyVault() };
}

/** Applies one action in a transaction, so a change made at the same time on the website is never overwritten. */
export async function changeVault(uid: string, action: Action): Promise<Snapshot> {
  const ref = vaultRef(uid);
  return firestore().runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    const current = snapshot.exists ? parse(snapshot.data()) : { version: 0, data: emptyVault() };
    const next = { version: current.version + 1, data: applyAction(current.data, action) };
    if (Buffer.byteLength(JSON.stringify(next)) > maxBytes) throw new Error("This vault is full. Shorten or remove a note before saving.");
    tx.set(ref, next);
    return next;
  });
}
