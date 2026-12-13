import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { scopes } from "./config.ts";

/** The signed-in person's uid, from the access token checked by requireBearerAuth (never from tool arguments). */
export function userOf(authInfo: AuthInfo | undefined): string {
  const uid = authInfo?.extra?.uid;
  if (typeof uid !== "string" || !uid) throw new Error("Sign-in required.");
  return uid;
}

/** Whether the person allowed this app to see private details (off unless they ticked it when connecting). */
export const mayReadPrivate = (authInfo: AuthInfo | undefined) => !!authInfo?.scopes.includes(scopes.privateRead);

/** Whether the person allowed this app to create and edit notes ("Create and edit" when connecting). */
export const mayWrite = (authInfo: AuthInfo | undefined) => !!authInfo?.scopes.includes(scopes.write);
