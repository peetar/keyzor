/**
 * OAuth 2.0 Device Authorization Grant (RFC 8628), spec §4.2. Used by the
 * `keyzor` CLI: it gets a device code + short user code, the user approves at
 * /device in a signed-in browser, and the CLI polls /oauth/token.
 */
import crypto from "crypto";
import { and, eq } from "drizzle-orm";
import { db, ensureDatabaseReady } from "@/db";
import * as schema from "@/db/schema";
import {
  DEVICE_CODE_TTL_MS,
  DEVICE_POLL_INTERVAL_S,
  FIRST_PARTY_CLI_CLIENT_ID,
  FIRST_PARTY_CLI_CLIENT_NAME,
  TOKEN_PREFIX,
  isValidResource,
  normalizeResource,
} from "./config";
import { OAuthClient } from "./clients";
import { generateId, generateOpaqueToken, hashSecret } from "./crypto";
import { OAuthError } from "./errors";
import {
  ConsentChoices,
  TokenResponse,
  isGrantActive,
  issueTokenPair,
  saveConsentGrant,
  touchGrant,
} from "./service";

export type PendingDevice = typeof schema.oauthPendingAuthorizations.$inferSelect;

// RFC 8628 §6.1: consonants only (no vowels → no words; no 0/O, 1/I confusion).
const USER_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";
const USER_CODE_LENGTH = 8;

export function generateUserCode(): string {
  let out = "";
  for (let i = 0; i < USER_CODE_LENGTH; i++) {
    out += USER_CODE_ALPHABET[crypto.randomInt(USER_CODE_ALPHABET.length)];
  }
  return out;
}

/** "kqm7-2xhp" → "KQM72XHP" stripped to the alphabet; null when it can't be a valid code. */
export function normalizeUserCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.toUpperCase().replace(/[^A-Z]/g, "");
  if (cleaned.length !== USER_CODE_LENGTH) return null;
  for (const ch of cleaned) if (!USER_CODE_ALPHABET.includes(ch)) return null;
  return cleaned;
}

export function formatUserCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function cleanDeviceName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const name = raw.replace(/[^\w .\-()]/g, "").trim().slice(0, 60);
  return name || null;
}

/** The CLI's client row is created on first use (no migration step needed). */
export async function ensureFirstPartyCliClient(): Promise<OAuthClient> {
  await ensureDatabaseReady();
  await db
    .insert(schema.oauthClients)
    .values({
      id: FIRST_PARTY_CLI_CLIENT_ID,
      clientName: FIRST_PARTY_CLI_CLIENT_NAME,
      redirectUris: [],
      registrationType: "first_party",
      verified: true,
    })
    .onConflictDoNothing();
  const [client] = await db
    .select()
    .from(schema.oauthClients)
    .where(eq(schema.oauthClients.id, FIRST_PARTY_CLI_CLIENT_ID));
  return client;
}

export interface DeviceAuthorizationResponse {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string;
  expires_in: number;
  interval: number;
}

/** POST /oauth/device_authorization */
export async function createDeviceAuthorization(input: {
  clientId: string;
  resource?: string | null;
  deviceName?: string | null;
  location: string | null;
  baseUrl: string;
}): Promise<DeviceAuthorizationResponse> {
  await ensureDatabaseReady();
  if (input.clientId !== FIRST_PARTY_CLI_CLIENT_ID) {
    throw new OAuthError(
      "unauthorized_client",
      "Only the keyzor CLI may use the device flow. MCP clients should use the authorization code flow."
    );
  }
  const client = await ensureFirstPartyCliClient();

  // The CLI talks to the MCP endpoint, so that's the default audience.
  const resource = input.resource || `${input.baseUrl}/mcp`;
  if (!isValidResource(resource, input.baseUrl)) {
    throw new OAuthError("invalid_target", `resource must be ${input.baseUrl}/mcp or ${input.baseUrl}/api.`);
  }

  const deviceCode = generateOpaqueToken(TOKEN_PREFIX.deviceCode);
  const expiresAt = new Date(Date.now() + DEVICE_CODE_TTL_MS);

  // A user-code collision is astronomically unlikely, but the unique index makes it safe to retry.
  for (let attempt = 0; attempt < 5; attempt++) {
    const userCode = generateUserCode();
    try {
      await db.insert(schema.oauthPendingAuthorizations).values({
        id: generateId("authz_"),
        kind: "device",
        codeHash: hashSecret(deviceCode),
        userCode: hashSecret(userCode),
        clientId: client.id,
        resource: normalizeResource(resource),
        status: "pending",
        expiresAt,
        deviceName: cleanDeviceName(input.deviceName),
        requestLocation: input.location,
        pollInterval: DEVICE_POLL_INTERVAL_S,
      });
    } catch (err) {
      if (attempt < 4) continue;
      throw err;
    }
    const display = formatUserCode(userCode);
    return {
      device_code: deviceCode,
      user_code: display,
      verification_uri: `${input.baseUrl}/device`,
      verification_uri_complete: `${input.baseUrl}/device?user_code=${display}`,
      expires_in: Math.floor(DEVICE_CODE_TTL_MS / 1000),
      interval: DEVICE_POLL_INTERVAL_S,
    };
  }
  throw new OAuthError("server_error", "Could not create a device code.", 500);
}

export type DeviceLookup =
  | { ok: true; pending: PendingDevice; client: OAuthClient; userCode: string }
  | { ok: false; reason: "invalid" | "expired" | "used" };

/** Finds a pending device request by the code the user typed. */
export async function lookupDeviceRequest(rawUserCode: string | null | undefined): Promise<DeviceLookup> {
  await ensureDatabaseReady();
  const userCode = normalizeUserCode(rawUserCode);
  if (!userCode) return { ok: false, reason: "invalid" };

  const [row] = await db
    .select({ pending: schema.oauthPendingAuthorizations, client: schema.oauthClients })
    .from(schema.oauthPendingAuthorizations)
    .innerJoin(schema.oauthClients, eq(schema.oauthPendingAuthorizations.clientId, schema.oauthClients.id))
    .where(
      and(
        eq(schema.oauthPendingAuthorizations.userCode, hashSecret(userCode)),
        eq(schema.oauthPendingAuthorizations.kind, "device")
      )
    );
  if (!row) return { ok: false, reason: "invalid" };
  if (row.pending.status !== "pending") return { ok: false, reason: "used" };
  if (row.pending.expiresAt.getTime() <= Date.now()) return { ok: false, reason: "expired" };
  return { ok: true, pending: row.pending, client: row.client, userCode };
}

export function defaultDeviceLabel(client: OAuthClient, deviceName: string | null): string {
  return deviceName ? `${client.clientName} (${deviceName})` : client.clientName;
}

/** User approved on /device: create a fresh grant and mark the device code approved. */
export async function approveDeviceRequest(input: {
  userId: string;
  userCode: string;
  choices: ConsentChoices;
}): Promise<void> {
  const lookup = await lookupDeviceRequest(input.userCode);
  if (!lookup.ok) {
    throw new OAuthError("invalid_grant", "This code is no longer valid. Run the login command again.");
  }
  const grantId = await saveConsentGrant({
    userId: input.userId,
    client: lookup.client,
    choices: {
      ...input.choices,
      label: input.choices.label.trim() || defaultDeviceLabel(lookup.client, lookup.pending.deviceName),
    },
    reuseExisting: false,
  });
  const updated = await db
    .update(schema.oauthPendingAuthorizations)
    .set({ status: "approved", userId: input.userId, grantId })
    .where(
      and(
        eq(schema.oauthPendingAuthorizations.id, lookup.pending.id),
        eq(schema.oauthPendingAuthorizations.status, "pending")
      )
    )
    .returning({ id: schema.oauthPendingAuthorizations.id });
  if (updated.length === 0) {
    // Someone else (another tab) got there first; don't leave an orphaned grant.
    await db.delete(schema.agentGrants).where(eq(schema.agentGrants.id, grantId));
    throw new OAuthError("invalid_grant", "This code was already used.");
  }
}

export async function denyDeviceRequest(userId: string, userCode: string): Promise<void> {
  const lookup = await lookupDeviceRequest(userCode);
  if (!lookup.ok) return;
  await db
    .update(schema.oauthPendingAuthorizations)
    .set({ status: "denied", userId })
    .where(
      and(
        eq(schema.oauthPendingAuthorizations.id, lookup.pending.id),
        eq(schema.oauthPendingAuthorizations.status, "pending")
      )
    );
}

/** grant_type=urn:ietf:params:oauth:grant-type:device_code (RFC 8628 §3.4–3.5). */
export async function pollDeviceToken(input: {
  deviceCode: string;
  clientId: string;
  location: string | null;
  now?: number;
}): Promise<TokenResponse> {
  await ensureDatabaseReady();
  const now = input.now ?? Date.now();
  if (!input.deviceCode || !input.clientId) {
    throw new OAuthError("invalid_request", "device_code and client_id are required.");
  }
  const [pending] = await db
    .select()
    .from(schema.oauthPendingAuthorizations)
    .where(
      and(
        eq(schema.oauthPendingAuthorizations.codeHash, hashSecret(input.deviceCode)),
        eq(schema.oauthPendingAuthorizations.kind, "device")
      )
    );
  if (!pending || pending.clientId !== input.clientId) {
    throw new OAuthError("invalid_grant", "Unknown device code.");
  }
  if (pending.status === "consumed") {
    throw new OAuthError("invalid_grant", "This device code was already used.");
  }
  if (pending.expiresAt.getTime() <= now) {
    throw new OAuthError("expired_token", "The device code expired. Run the login command again.");
  }
  if (pending.status === "denied") {
    throw new OAuthError("access_denied", "The user declined this connection.");
  }

  // §3.5 slow_down: polling faster than the interval adds 5 seconds to it.
  const interval = pending.pollInterval ?? DEVICE_POLL_INTERVAL_S;
  const tooFast = pending.lastPolledAt && now - pending.lastPolledAt.getTime() < interval * 1000 - 250;
  await db
    .update(schema.oauthPendingAuthorizations)
    .set({ lastPolledAt: new Date(now), ...(tooFast ? { pollInterval: interval + 5 } : {}) })
    .where(eq(schema.oauthPendingAuthorizations.id, pending.id));
  if (tooFast) {
    throw new OAuthError("slow_down", `Polling too fast. Wait at least ${interval + 5} seconds between requests.`);
  }

  if (pending.status === "pending") {
    throw new OAuthError("authorization_pending", "Waiting for the user to approve in the browser.");
  }

  const consumed = await db
    .update(schema.oauthPendingAuthorizations)
    .set({ status: "consumed" })
    .where(
      and(
        eq(schema.oauthPendingAuthorizations.id, pending.id),
        eq(schema.oauthPendingAuthorizations.status, "approved")
      )
    )
    .returning();
  if (consumed.length === 0 || !pending.grantId) {
    throw new OAuthError("invalid_grant", "This device code was already used.");
  }

  const [grant] = await db.select().from(schema.agentGrants).where(eq(schema.agentGrants.id, pending.grantId));
  if (!grant || !isGrantActive(grant)) {
    throw new OAuthError("invalid_grant", "This agent connection is no longer active.");
  }
  await touchGrant(grant.id, input.location);
  return issueTokenPair(grant, pending.id, pending.resource);
}
