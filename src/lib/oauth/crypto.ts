import crypto from "crypto";

/** 256 bits of randomness, base64url, with a scanner-friendly prefix. */
export function generateOpaqueToken(prefix: string): string {
  return `${prefix}${crypto.randomBytes(32).toString("base64url")}`;
}

export function generateId(prefix: string): string {
  return `${prefix}${crypto.randomBytes(10).toString("hex")}`;
}

/** Tokens and codes are only ever stored as SHA-256 hashes. */
export function hashSecret(raw: string): string {
  return crypto.createHash("sha256").update(raw.trim()).digest("hex");
}

/** RFC 7636 S256: BASE64URL(SHA256(code_verifier)) === code_challenge. */
export function verifyPkceS256(codeVerifier: string, codeChallenge: string): boolean {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(codeVerifier)) return false;
  const computed = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  const a = Buffer.from(computed);
  const b = Buffer.from(codeChallenge);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function isValidCodeChallenge(challenge: string): boolean {
  // S256 output is always 43 base64url characters
  return /^[A-Za-z0-9\-_]{43}$/.test(challenge);
}
