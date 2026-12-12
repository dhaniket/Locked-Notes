// Fills the local test user's vault with sample data in the Firestore emulator: npm run seed (emulator running).
import { changeVault, readVault } from "./store.ts";

const uid = process.env.DEV_USER_ID;
if (!process.env.FIRESTORE_EMULATOR_HOST || !uid) throw new Error("Seeding only runs against the Firestore emulator (see emulator.env).");
if ((await readVault(uid)).version > 0) { console.log("The test vault already has data; nothing changed."); process.exit(0); }

const note = (title: string, text: string, type: "Preference" | "Context" | "Instruction" | "Session", collectionId = "general") =>
  ({ kind: "create", fields: { title, text, type, collectionId, icon: type === "Session" ? "history" : "pen", color: "violet" } }) as const;
await changeVault(uid, { kind: "collection", name: "Work", color: "blue" });
const work = (await readVault(uid)).data.collections.find(c => c.name === "Work")!.id;
await changeVault(uid, note("Writing style", "Short, direct answers. Use examples.", "Preference"));
await changeVault(uid, note("Current project", "Locked Notes: a vault for AI context. Client: [[CLIENT: Acme Corp]].", "Context", work));
await changeVault(uid, note("Code review", "Point out bugs first, then style.", "Instruction", work));
await changeVault(uid, note("Plan the MCP server", "## Goal\nPlan the MCP server\n## Next steps\nPhase 1", "Session"));
const { data } = await readVault(uid);
await changeVault(uid, { kind: "bundle", name: "Work chat", noteIds: data.notes.filter(n => n.type !== "Session").map(n => n.id), target: "project" });
await changeVault(uid, { kind: "star", id: data.notes.find(n => n.title === "Writing style")!.id, starred: true });
console.log("Seeded the test vault for " + uid + ".");
