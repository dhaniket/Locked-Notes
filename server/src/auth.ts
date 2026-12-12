// Who is calling. Phase 1 has no sign-in yet: local requests act as DEV_USER_ID, and only while the Firestore
// emulator is used, so this can never open a real vault. Phase 4 replaces it with OAuth access tokens.
import type { NextFunction, Request, Response } from "express";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";

export type AuthedRequest = Request & { auth?: AuthInfo };

export function devAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const uid = process.env.DEV_USER_ID;
  if (!uid || !process.env.FIRESTORE_EMULATOR_HOST) {
    res.status(401).json({ jsonrpc: "2.0", error: { code: -32001, message: "Sign-in required." }, id: null });
    return;
  }
  req.auth = { token: "local-dev", clientId: "local-dev", scopes: ["notes.read"], extra: { uid } };
  next();
}

/** The signed-in person's uid, from the request's auth info. */
export function userOf(authInfo: AuthInfo | undefined): string {
  const uid = authInfo?.extra?.uid;
  if (typeof uid !== "string" || !uid) throw new Error("Sign-in required.");
  return uid;
}
