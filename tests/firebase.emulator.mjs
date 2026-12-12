// Run via firebase emulators:exec with the demo project in the README.
import assert from "node:assert/strict";
import { createServer } from "vite";
import { createUserWithEmailAndPassword, signOut } from "firebase/auth";
import { doc, getDoc, getFirestore, setDoc, deleteDoc, collection, getDocs } from "firebase/firestore/lite";

assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8080");
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
process.env.VITE_USE_FIREBASE_EMULATORS = "true";
const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: "custom" });
try {
  const { auth, app } = await vite.ssrLoadModule("/src/lib/firebase.ts");
  const { accessVault, deleteVault, listConnections, disconnectApp } = await vite.ssrLoadModule("/src/lib/storage.ts");
  const { removeAccount } = await vite.ssrLoadModule("/src/lib/firebase.ts");
  assert.equal(app.options.projectId, "demo-locked-notes");
  const db = getFirestore(app);
  const createAccount = async () => (await createUserWithEmailAndPassword(auth, crypto.randomUUID() + "@example.test", "Example-test-only-123")).user;
  const alice = await createAccount();
  const start = await accessVault(alice.uid);
  assert.equal(start.version, 1);
  assert.equal(start.data.notes.length, 0);
  const created = await accessVault(alice.uid, { version: 1, action: { kind: "create", fields: { title: "Emulator note", text: "First note.", collectionId: start.data.collections[0].id, type: "Preference", icon: "pen", color: "violet" } } });
  const first = created.data.notes[0];
  const updated = await accessVault(alice.uid, { version: 2, action: { kind: "edit", id: first.id, fields: { ...first, text: "Private test edit." } } });
  assert.equal(updated.version, 3);
  assert.equal((await accessVault(alice.uid)).data.notes[0].text, "Private test edit.");
  await assert.rejects(accessVault(alice.uid, { version: 2, action: { kind: "remove", id: first.id } }), /changed in another tab/);
  const aliceRef = doc(db, "vaults", alice.uid);
  const denied = error => error.code === "permission-denied";
  await assert.rejects(setDoc(aliceRef, { ...updated, version: 5 }), denied);
  await assert.rejects(setDoc(aliceRef, { ...updated, version: 4, unexpected: true }), denied);
  await assert.rejects(setDoc(aliceRef, { version: 4, data: { notes: [], collections: [] } }), denied);
  await assert.rejects(setDoc(aliceRef, { version: 4, data: { ...updated.data, bundles: "not-a-list" } }), denied);
  const bundled = await accessVault(alice.uid, { version: 3, action: { kind: "bundle", name: "Emulator bundle", noteIds: [first.id] } });
  assert.ok(bundled.data.bundles.some(b => b.name === "Emulator bundle"));
  await assert.rejects(getDocs(collection(db, "vaults")), denied);
  await signOut(auth);
  await assert.rejects(getDoc(aliceRef), denied);
  await assert.rejects(deleteDoc(aliceRef), denied);
  const bob = await createAccount();
  assert.equal((await accessVault(bob.uid)).version, 1);
  await assert.rejects(getDoc(aliceRef), denied);
  await assert.rejects(setDoc(aliceRef, { ...updated, version: 3 }), denied);
  await assert.rejects(deleteDoc(aliceRef), denied);
  await assert.rejects(deleteVault(alice.uid), /sign in again/);
  // Connected apps: only the MCP server writes them (here via the emulator's admin access); the owner may read and delete.
  const asServer = (uid, id) => fetch("http://" + process.env.FIRESTORE_EMULATOR_HOST + "/v1/projects/demo-locked-notes/databases/(default)/documents/users/" + uid + "/connections?documentId=" + id, {
    method: "POST", headers: { authorization: "Bearer owner", "content-type": "application/json" },
    body: JSON.stringify({ fields: { clientId: { stringValue: id }, clientName: { stringValue: "Claude" }, redirectHost: { stringValue: "claude.ai" }, scopes: { arrayValue: { values: [{ stringValue: "notes:read" }] } }, createdAt: { integerValue: "1" }, lastUsedAt: { integerValue: "2" }, version: { integerValue: "1" } } })
  }).then(res => assert.equal(res.status, 200));
  await asServer(bob.uid, "app-1");
  await asServer(alice.uid, "app-2");
  assert.deepEqual((await listConnections(bob.uid)).map(c => c.clientName), ["Claude"]);
  await assert.rejects(getDocs(collection(db, "users", alice.uid, "connections")), denied);
  await assert.rejects(deleteDoc(doc(db, "users", alice.uid, "connections", "app-2")), denied);
  await assert.rejects(setDoc(doc(db, "users", bob.uid, "connections", "fake"), { clientName: "Fake" }), denied);
  await disconnectApp(bob.uid, "app-1");
  assert.equal((await listConnections(bob.uid)).length, 0);
  await asServer(bob.uid, "app-3");
  // Delete my data: Bob deletes his own vault (disconnecting his apps), then his sign-in.
  const bobRef = doc(db, "vaults", bob.uid);
  await deleteVault(bob.uid);
  assert.equal((await getDoc(bobRef)).exists(), false);
  assert.equal((await listConnections(bob.uid)).length, 0);
  await deleteVault(bob.uid);
  await removeAccount();
  assert.equal(auth.currentUser, null);
  await assert.rejects(getDoc(bobRef), denied);
  console.log("Passed: first sign-in (empty vault), saved edits, bundles, stale changes, guest/cross-account access rules, connected apps, and Delete my data.");
} finally { await vite.close(); }
