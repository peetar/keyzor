/**
 * OAuth client registration: Dynamic Client Registration (RFC 7591) and
 * Client ID Metadata Documents (an https URL as client_id). Spec §4.3 tiers:
 *
 * | Client type        | Redirect URIs allowed                          |
 * | DCR (unknown)      | loopback, or Antigravity's published callbacks |
 * | CIMD               | loopback, or https on the client_id's hostname |
 * | verified           | as registered                                  |
 */
import { eq } from "drizzle-orm";
import { db, ensureDatabaseReady } from "@/db";
import * as schema from "@/db/schema";
import { CIMD_REFRESH_MS, KNOWN_CLIENT_DOMAINS } from "./config";
import { generateId } from "./crypto";
import { OAuthError } from "./errors";
import { isAllowedSelfRegisteredRedirectUri, isHttpsRedirectOnHost, isLoopbackRedirectUri } from "./redirect-uris";

export type OAuthClient = typeof schema.oauthClients.$inferSelect;

const MAX_REDIRECT_URIS = 10;
const MAX_CLIENT_NAME = 100;
const CIMD_MAX_BYTES = 64 * 1024;
const CIMD_TIMEOUT_MS = 5000;

export interface ClientTrust {
  tier: "unverified" | "domain" | "verified";
  label: string; // shown on the consent screen
}

export function describeClientTrust(client: OAuthClient): ClientTrust {
  if (client.verified) return { tier: "verified", label: "Verified" };
  if (client.registrationType === "cimd") {
    return { tier: "domain", label: `from ${new URL(client.id).hostname}` };
  }
  return { tier: "unverified", label: "Name provided by the app, not verified" };
}

function cleanClientName(raw: unknown, fallback: string): string {
  const name = typeof raw === "string" ? raw.replace(/[\u0000-\u001f]/g, "").trim() : "";
  return (name || fallback).slice(0, MAX_CLIENT_NAME);
}

/** POST /oauth/register. Self-registered clients may only use loopback or allowlisted redirects. */
export async function registerDynamicClient(body: Record<string, unknown>): Promise<OAuthClient> {
  await ensureDatabaseReady();

  const redirectUris = body.redirect_uris;
  if (!Array.isArray(redirectUris) || redirectUris.length === 0) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must be a non-empty array.");
  }
  if (redirectUris.length > MAX_REDIRECT_URIS) {
    throw new OAuthError("invalid_redirect_uri", `At most ${MAX_REDIRECT_URIS} redirect_uris are allowed.`);
  }
  for (const uri of redirectUris) {
    if (typeof uri !== "string" || !isAllowedSelfRegisteredRedirectUri(uri)) {
      throw new OAuthError(
        "invalid_redirect_uri",
        "Self-registered clients may only use loopback redirect URIs (http://127.0.0.1:<port>, http://localhost:<port>, http://[::1]:<port>). Hosted clients should use a Client ID Metadata Document."
      );
    }
  }

  const authMethod = body.token_endpoint_auth_method;
  if (authMethod !== undefined && authMethod !== "none") {
    throw new OAuthError("invalid_client_metadata", "Only public clients are supported (token_endpoint_auth_method: none).");
  }

  const grantTypes = body.grant_types;
  if (
    grantTypes !== undefined &&
    (!Array.isArray(grantTypes) ||
      grantTypes.some((g) => g !== "authorization_code" && g !== "refresh_token"))
  ) {
    throw new OAuthError("invalid_client_metadata", "Supported grant_types: authorization_code, refresh_token.");
  }

  const [client] = await db
    .insert(schema.oauthClients)
    .values({
      id: generateId("kzc_"),
      clientName: cleanClientName(body.client_name, "Unnamed agent"),
      redirectUris: redirectUris as string[],
      registrationType: "dcr",
      verified: false,
    })
    .returning();
  return client;
}

/** True for strings that look like a CIMD client_id (an https URL with a path). */
export function isClientIdMetadataUrl(clientId: string): boolean {
  try {
    const u = new URL(clientId);
    return u.protocol === "https:" && u.pathname.length > 1 && !u.hash;
  } catch {
    return false;
  }
}

function isDisallowedMetadataHost(hostname: string): boolean {
  // Basic SSRF guard: no IP literals, no localhost, no internal-looking names.
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".internal")) {
    return true;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) return true;
  if (hostname.startsWith("[") || hostname.includes(":")) return true;
  return !hostname.includes(".");
}

async function fetchClientMetadataDocument(clientId: string): Promise<{
  clientName: string;
  redirectUris: string[];
}> {
  const url = new URL(clientId);
  if (isDisallowedMetadataHost(url.hostname)) {
    throw new OAuthError("invalid_client", "Client metadata URL host is not allowed.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CIMD_TIMEOUT_MS);
  let text: string;
  try {
    const res = await fetch(clientId, {
      headers: { Accept: "application/json" },
      redirect: "error",
      signal: controller.signal,
    });
    if (!res.ok) throw new OAuthError("invalid_client", `Client metadata document returned HTTP ${res.status}.`);
    const declared = Number(res.headers.get("content-length") || "0");
    if (declared > CIMD_MAX_BYTES) throw new OAuthError("invalid_client", "Client metadata document is too large.");
    text = await res.text();
    if (text.length > CIMD_MAX_BYTES) throw new OAuthError("invalid_client", "Client metadata document is too large.");
  } catch (err) {
    if (err instanceof OAuthError) throw err;
    throw new OAuthError("invalid_client", "Could not fetch the client metadata document.");
  } finally {
    clearTimeout(timer);
  }

  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new OAuthError("invalid_client", "Client metadata document is not valid JSON.");
  }
  if (doc.client_id !== clientId) {
    throw new OAuthError("invalid_client", "Client metadata document's client_id does not match its URL.");
  }
  const redirectUris = doc.redirect_uris;
  if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > MAX_REDIRECT_URIS) {
    throw new OAuthError("invalid_client", "Client metadata document must list 1–10 redirect_uris.");
  }
  for (const uri of redirectUris) {
    if (
      typeof uri !== "string" ||
      !(isLoopbackRedirectUri(uri) || isHttpsRedirectOnHost(uri, url.hostname))
    ) {
      throw new OAuthError(
        "invalid_client",
        "Metadata-document clients may use loopback redirect URIs or https URIs on the client_id's own hostname."
      );
    }
  }
  if (doc.token_endpoint_auth_method !== undefined && doc.token_endpoint_auth_method !== "none") {
    throw new OAuthError("invalid_client", "Only public clients are supported (token_endpoint_auth_method: none).");
  }

  return {
    clientName: cleanClientName(doc.client_name, url.hostname),
    redirectUris: redirectUris as string[],
  };
}

/**
 * Looks up a client by client_id. CIMD clients (https URL ids) are fetched on
 * first use and refreshed daily. Returns null for unknown non-URL ids.
 */
export async function resolveClient(clientId: string): Promise<OAuthClient | null> {
  await ensureDatabaseReady();
  if (!clientId || clientId.length > 2048) return null;

  const [existing] = await db
    .select()
    .from(schema.oauthClients)
    .where(eq(schema.oauthClients.id, clientId));

  if (!isClientIdMetadataUrl(clientId)) {
    return existing ?? null;
  }

  const fresh =
    existing?.metadataFetchedAt &&
    Date.now() - existing.metadataFetchedAt.getTime() < CIMD_REFRESH_MS;
  if (existing && fresh) return existing;

  const meta = await fetchClientMetadataDocument(clientId);
  const verified = KNOWN_CLIENT_DOMAINS.includes(new URL(clientId).hostname);
  const now = new Date();

  if (existing) {
    const [updated] = await db
      .update(schema.oauthClients)
      .set({ clientName: meta.clientName, redirectUris: meta.redirectUris, verified, metadataFetchedAt: now })
      .where(eq(schema.oauthClients.id, clientId))
      .returning();
    return updated;
  }

  const [created] = await db
    .insert(schema.oauthClients)
    .values({
      id: clientId,
      clientName: meta.clientName,
      redirectUris: meta.redirectUris,
      registrationType: "cimd",
      verified,
      metadataFetchedAt: now,
    })
    .returning();
  return created;
}
