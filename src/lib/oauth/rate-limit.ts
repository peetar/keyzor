/**
 * Fixed-window rate limits stored in Postgres, so they hold across serverless
 * instances. Keys are hashed; raw IPs are never stored.
 */
import { lt, sql } from "drizzle-orm";
import { db, ensureDatabaseReady } from "@/db";
import * as schema from "@/db/schema";
import { hashSecret } from "./crypto";
import { OAuthError } from "./errors";

export interface RateLimitRule {
  name: string;
  limit: number;
  windowMs: number;
}

export const RATE_LIMITS = {
  register: { name: "register", limit: 20, windowMs: 60 * 60 * 1000 },
  token: { name: "token", limit: 300, windowMs: 10 * 60 * 1000 },
  deviceAuthorization: { name: "device_authorization", limit: 20, windowMs: 10 * 60 * 1000 },
  // User-code entry on /device: stops brute-forcing someone else's pending code.
  deviceEntryUser: { name: "device_entry_user", limit: 15, windowMs: 10 * 60 * 1000 },
  deviceEntryIp: { name: "device_entry_ip", limit: 30, windowMs: 10 * 60 * 1000 },
} satisfies Record<string, RateLimitRule>;

/** Best-effort client IP from proxy headers (Vercel sets x-real-ip / x-forwarded-for). */
export function getClientIp(h: Headers): string {
  const forwarded = h.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return h.get("x-real-ip")?.trim() || "unknown";
}

/** Counts one hit; returns false (and how long to wait) once the window's limit is exceeded. */
export async function hitRateLimit(
  rule: RateLimitRule,
  subject: string,
  now = Date.now()
): Promise<{ ok: boolean; retryAfterS: number }> {
  if (process.env.KEYZOR_DISABLE_RATE_LIMITS === "1") return { ok: true, retryAfterS: 0 };
  await ensureDatabaseReady();
  const bucket = Math.floor(now / rule.windowMs);
  const key = `${rule.name}:${hashSecret(subject).slice(0, 32)}:${bucket}`;
  const windowStart = new Date(bucket * rule.windowMs);

  const [row] = await db
    .insert(schema.oauthRateLimits)
    .values({ key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: schema.oauthRateLimits.key,
      set: { count: sql`${schema.oauthRateLimits.count} + 1` },
    })
    .returning({ count: schema.oauthRateLimits.count });

  const retryAfterS = Math.max(1, Math.ceil(((bucket + 1) * rule.windowMs - now) / 1000));
  return { ok: (row?.count ?? 1) <= rule.limit, retryAfterS };
}

/** Throws a 429 OAuthError when the limit is exceeded. */
export async function enforceRateLimit(rule: RateLimitRule, subject: string): Promise<void> {
  const result = await hitRateLimit(rule, subject);
  if (!result.ok) {
    throw new RateLimitedError(result.retryAfterS);
  }
}

export class RateLimitedError extends OAuthError {
  constructor(public readonly retryAfterS: number) {
    super("too_many_requests", `Too many requests. Try again in ${retryAfterS} seconds.`, 429);
  }
}

export async function cleanupRateLimits(): Promise<void> {
  await ensureDatabaseReady();
  const cutoff = new Date(Date.now() - 2 * 60 * 60 * 1000);
  await db.delete(schema.oauthRateLimits).where(lt(schema.oauthRateLimits.windowStart, cutoff));
}
