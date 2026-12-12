// Small helpers for the server's own tokens: HS256-signed JWT access tokens, and random opaque values stored only as hashes.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const b64 = (data: Buffer | string) => Buffer.from(data).toString("base64url");
const header = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));

export type AccessClaims = { iss: string; aud: string; sub: string; client_id: string; scope: string; ver: number; iat: number; exp: number };

export function signAccessToken(claims: AccessClaims, secret: string) {
  const body = header + "." + b64(JSON.stringify(claims));
  return body + "." + createHmac("sha256", secret).update(body).digest("base64url");
}

/** The token's claims if its signature, issuer, audience and expiry are valid; otherwise null. */
export function verifyAccessToken(token: string, secret: string, expected: { iss: string; aud: string }): AccessClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== header) return null;
  const want = createHmac("sha256", secret).update(parts[0] + "." + parts[1]).digest();
  const got = Buffer.from(parts[2], "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  let claims: AccessClaims;
  try { claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")); } catch { return null; }
  if (claims.iss !== expected.iss || claims.aud !== expected.aud || typeof claims.exp !== "number" || claims.exp <= Date.now() / 1000) return null;
  if (typeof claims.sub !== "string" || typeof claims.client_id !== "string" || typeof claims.ver !== "number") return null;
  return claims;
}

export const randomToken = () => randomBytes(32).toString("base64url");
export const hash = (value: string) => createHash("sha256").update(value).digest("hex");
