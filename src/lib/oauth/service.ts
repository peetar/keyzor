/**
 * Agent auth v2 authorization server core (spec §4–§7): authorization
 * requests, consent → auth codes, token exchange with refresh rotation and
 * reuse detection, revocation, access-token validation, and grant management.
 */
import { and, desc, eq, inArray, isNull, lt } from "drizzle-orm";
import { db, ensureDatabaseReady } from "@/db";
import * as schema from "@/db/schema";
import { ensurePersonalKpp, listProjects } from "@/lib/services/lifecycle-service";
import {
  ACCESS_TOKEN_TTL_MS,
  ALL_AGENT_SCOPES,
  AUTH_CODE_TTL_MS,
  AgentScope,
  GRANT_IDLE_MS,
  GRANT_MAX_AGE_MS,
  REFRESH_TOKEN_IDLE_MS,
  TOKEN_PREFIX,
  isValidResource,
  normalizeResource,
  parseScopes,
} from "./config";
import { OAuthClient, resolveClient } from "./clients";
import {
  generateId,
  generateOpaqueToken,
  hashSecret,
  isValidCodeChallenge,
  verifyPkceS256,
} from "./crypto";
import { OAuthError } from "./errors";
import { findMatchingRedirectUri } from "./redirect-uris";

export type AgentGrant = typeof schema.agentGrants.$inferSelect;

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Coarse "City, CC" from Vercel's geolocation headers. Raw IPs are never stored. */
export function getCoarseLocation(req: Request): string | null {
  const rawCity = req.headers.get("x-vercel-ip-city");
  const country = req.headers.get("x-vercel-ip-country");
  let city = "";
  try {
    city = rawCity ? decodeURIComponent(rawCity) : "";
  } catch {
    city = "";
  }
  const parts = [city, country].filter((p) => p && p.trim()).map((p) => p!.trim().slice(0, 60));
  return parts.length ? parts.join(", ") : null;
}

export function isGrantActive(grant: AgentGrant, now = new Date()): boolean {
  if (grant.revokedAt) return false;
  if (grant.expiresAt.getTime() <= now.getTime()) return false;
  const lastActivity = (grant.lastUsedAt ?? grant.createdAt).getTime();
  return now.getTime() - lastActivity < GRANT_IDLE_MS;
}

function appendParams(uri: string, params: Record<string, string | null | undefined>): string {
  const url = new URL(uri);
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined) url.searchParams.set(k, v);
  }
  return url.toString();
}

async function getAccessibleProjects(userId: string) {
  const projects = await listProjects(userId);
  return projects.map((p) => ({ id: p.id, name: p.name, slug: p.slug, ref: p.ref, type: p.type, ownerId: p.ownerId }));
}

// ─── Authorization requests ─────────────────────────────────────────────────

export interface AuthorizeRequest {
  client: OAuthClient;
  redirectUri: string;
  state: string | null;
  codeChallenge: string;
  resource: string;
  scopes: AgentScope[];
}

export type AuthorizeValidation =
  | { ok: true; request: AuthorizeRequest }
  | { ok: false; redirectTo: null; error: string; description: string }
  | { ok: false; redirectTo: string; error: string; description: string };

type ParamSource = { get(name: string): string | null };

/**
 * Validates GET /oauth/authorize parameters. Problems with client_id or
 * redirect_uri are shown to the user (never redirected, RFC 6749 §4.1.2.1);
 * everything else is returned to the client's redirect URI.
 */
export async function validateAuthorizeRequest(
  params: ParamSource,
  baseUrl: string
): Promise<AuthorizeValidation> {
  const clientId = params.get("client_id") || "";
  const redirectUri = params.get("redirect_uri") || "";
  const state = params.get("state");

  let client: OAuthClient | null = null;
  try {
    client = await resolveClient(clientId);
  } catch (err) {
    const description = err instanceof OAuthError ? err.description : "Unknown client.";
    return { ok: false, redirectTo: null, error: "invalid_client", description };
  }
  if (!client) {
    return { ok: false, redirectTo: null, error: "invalid_client", description: "Unknown client_id." };
  }
  if (!redirectUri || !findMatchingRedirectUri(client.redirectUris, redirectUri)) {
    return {
      ok: false,
      redirectTo: null,
      error: "invalid_request",
      description: "redirect_uri is missing or not registered for this client.",
    };
  }

  const fail = (error: string, description: string): AuthorizeValidation => ({
    ok: false,
    error,
    description,
    redirectTo: appendParams(redirectUri, {
      error,
      error_description: description,
      state,
      iss: baseUrl,
    }),
  });

  if (params.get("response_type") !== "code") {
    return fail("unsupported_response_type", "Only response_type=code is supported.");
  }
  const codeChallenge = params.get("code_challenge") || "";
  if (params.get("code_challenge_method") !== "S256" || !isValidCodeChallenge(codeChallenge)) {
    return fail("invalid_request", "PKCE is required: send code_challenge with code_challenge_method=S256.");
  }
  // RFC 8707 makes `resource` optional; MCP clients should send it, but some don't.
  // Default to the MCP audience so tokens are still audience-bound.
  const resource = params.get("resource") || `${baseUrl}/mcp`;
  if (!isValidResource(resource, baseUrl)) {
    return fail("invalid_target", `resource must be ${baseUrl}/mcp or ${baseUrl}/api.`);
  }

  return {
    ok: true,
    request: {
      client,
      redirectUri,
      state,
      codeChallenge,
      resource: normalizeResource(resource),
      scopes: parseScopes(params.get("scope")),
    },
  };
}

// ─── Consent ────────────────────────────────────────────────────────────────

export interface ConsentDefaults {
  projects: Array<{ id: string; name: string; slug: string; ref: string }>;
  selectedProjectIds: string[];
  allProjects: boolean;
  scopes: AgentScope[] | null; // null = use the request's scopes
  label: string | null;
  isReconnect: boolean;
  /**
   * The "Create a personal project for me" checkbox. Null (hidden) once the user
   * owns a KPP. Ticked only for people with no projects at all, so connecting an
   * agent to existing work never makes a project they didn't ask for.
   */
  personalProject: { checked: boolean } | null;
}

/**
 * Pre-fill for the consent screen (spec §4.3): an existing grant for this
 * client wins (reconnect); otherwise the 15-minute "connecting from project X"
 * hint; otherwise the user's only project; otherwise nothing selected.
 */
export async function getConsentDefaults(
  userId: string,
  clientId: string,
  opts: { reconnect?: boolean } = {}
): Promise<ConsentDefaults> {
  await ensureDatabaseReady();
  const projects = await getAccessibleProjects(userId);
  const accessibleIds = new Set(projects.map((p) => p.id));
  const personalProject = projects.some((p) => p.type === "kpp" && p.ownerId === userId)
    ? null
    : { checked: projects.length === 0 };

  const [existing] =
    opts.reconnect === false
      ? []
      : await db
          .select()
          .from(schema.agentGrants)
          .where(and(eq(schema.agentGrants.userId, userId), eq(schema.agentGrants.clientId, clientId)))
          .orderBy(desc(schema.agentGrants.createdAt))
          .limit(1);

  if (existing) {
    const rows = await db
      .select({ projectId: schema.agentGrantProjects.projectId })
      .from(schema.agentGrantProjects)
      .where(eq(schema.agentGrantProjects.grantId, existing.id));
    return {
      projects,
      selectedProjectIds: rows.map((r) => r.projectId).filter((id) => accessibleIds.has(id)),
      allProjects: existing.allProjects,
      scopes: existing.scopes.filter((s): s is AgentScope => (ALL_AGENT_SCOPES as string[]).includes(s)),
      label: existing.label,
      isReconnect: true,
      personalProject,
    };
  }

  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  const hint =
    user?.pendingConnectProjectId &&
    user.pendingConnectExpiresAt &&
    user.pendingConnectExpiresAt.getTime() > Date.now() &&
    accessibleIds.has(user.pendingConnectProjectId)
      ? user.pendingConnectProjectId
      : null;

  return {
    projects,
    selectedProjectIds: hint ? [hint] : projects.length === 1 ? [projects[0].id] : [],
    allProjects: false,
    scopes: null,
    label: null,
    isReconnect: false,
    personalProject,
  };
}

export interface ApproveInput {
  userId: string;
  request: AuthorizeRequest;
  baseUrl: string;
  scopes: string[];
  allProjects: boolean;
  projectIds: string[];
  createPersonalProject?: boolean;
  label: string;
}

/**
 * Records consent: creates or updates (reconnect) the user's grant for this
 * client, issues a single-use auth code, and returns the client redirect URL.
 */
export interface ConsentChoices {
  scopes: string[];
  allProjects: boolean;
  projectIds: string[];
  /** Also create the user's first KPP and include it in the grant. */
  createPersonalProject?: boolean;
  label: string;
}

/**
 * Validates what the user picked on a consent screen and writes the grant.
 * `reuseExisting` updates the user's latest grant for this client in place
 * (spec §4.3 reconnect); the device flow passes false so each CLI install
 * gets its own connection.
 */
export async function saveConsentGrant(input: {
  userId: string;
  client: OAuthClient;
  choices: ConsentChoices;
  reuseExisting: boolean;
}): Promise<string> {
  await ensureDatabaseReady();
  const { userId, client, choices } = input;

  const scopes = Array.from(new Set(choices.scopes)).filter((s): s is AgentScope =>
    (ALL_AGENT_SCOPES as string[]).includes(s)
  );
  if (scopes.length === 0) {
    throw new OAuthError("invalid_scope", "Choose at least one permission.");
  }

  const accessible = new Set((await getAccessibleProjects(userId)).map((p) => p.id));
  const personalId = choices.createPersonalProject ? await ensurePersonalKpp(userId) : null;
  if (personalId) accessible.add(personalId);
  const projectIds = choices.allProjects
    ? []
    : Array.from(new Set(personalId ? [...choices.projectIds, personalId] : choices.projectIds)).filter((id) => accessible.has(id));
  if (!choices.allProjects && projectIds.length === 0) {
    throw new OAuthError("invalid_request", "Choose at least one project.");
  }

  const label =
    (choices.label || client.clientName).replace(/[\u0000-\u001f]/g, "").trim().slice(0, 100) || client.clientName;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + GRANT_MAX_AGE_MS);

  const [existing] = input.reuseExisting
    ? await db
        .select()
        .from(schema.agentGrants)
        .where(and(eq(schema.agentGrants.userId, userId), eq(schema.agentGrants.clientId, client.id)))
        .orderBy(desc(schema.agentGrants.createdAt))
        .limit(1)
    : [];

  let grantId: string;
  if (existing) {
    grantId = existing.id;
    await db
      .update(schema.agentGrants)
      .set({ label, scopes, allProjects: choices.allProjects, expiresAt, revokedAt: null, lastUsedAt: now })
      .where(eq(schema.agentGrants.id, grantId));
    await db.delete(schema.agentGrantProjects).where(eq(schema.agentGrantProjects.grantId, grantId));
  } else {
    grantId = generateId("grt_");
    await db.insert(schema.agentGrants).values({
      id: grantId,
      userId,
      clientId: client.id,
      label,
      scopes,
      allProjects: choices.allProjects,
      expiresAt,
    });
  }
  if (projectIds.length > 0) {
    await db.insert(schema.agentGrantProjects).values(projectIds.map((projectId) => ({ grantId, projectId })));
  }

  // The pre-selection hint is single-use.
  await db
    .update(schema.users)
    .set({ pendingConnectProjectId: null, pendingConnectExpiresAt: null })
    .where(eq(schema.users.id, userId));

  return grantId;
}

export async function approveAuthorization(input: ApproveInput): Promise<string> {
  await ensureDatabaseReady();
  const { userId, request } = input;
  const grantId = await saveConsentGrant({
    userId,
    client: request.client,
    choices: {
      scopes: input.scopes,
      allProjects: input.allProjects,
      projectIds: input.projectIds,
      createPersonalProject: input.createPersonalProject,
      label: input.label,
    },
    reuseExisting: true,
  });
  const now = new Date();

  const code = generateOpaqueToken(TOKEN_PREFIX.authCode);
  await db.insert(schema.oauthPendingAuthorizations).values({
    id: generateId("authz_"),
    kind: "auth_code",
    codeHash: hashSecret(code),
    clientId: request.client.id,
    userId,
    grantId,
    redirectUri: request.redirectUri,
    codeChallenge: request.codeChallenge,
    resource: request.resource,
    status: "approved",
    expiresAt: new Date(now.getTime() + AUTH_CODE_TTL_MS),
  });

  return appendParams(request.redirectUri, { code, state: request.state, iss: input.baseUrl });
}

export function buildDeniedRedirect(request: AuthorizeRequest, baseUrl: string): string {
  return appendParams(request.redirectUri, {
    error: "access_denied",
    error_description: "The user declined to connect this agent.",
    state: request.state,
    iss: baseUrl,
  });
}

// ─── Tokens ─────────────────────────────────────────────────────────────────

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

export async function issueTokenPair(grant: AgentGrant, familyId: string, audience: string): Promise<TokenResponse> {
  const now = Date.now();
  const accessToken = generateOpaqueToken(TOKEN_PREFIX.access);
  const refreshToken = generateOpaqueToken(TOKEN_PREFIX.refresh);
  const refreshExpiry = Math.min(now + REFRESH_TOKEN_IDLE_MS, grant.expiresAt.getTime());

  await db.insert(schema.agentTokens).values([
    {
      id: generateId("tok_"),
      grantId: grant.id,
      familyId,
      tokenType: "access",
      tokenHash: hashSecret(accessToken),
      audience,
      expiresAt: new Date(now + ACCESS_TOKEN_TTL_MS),
    },
    {
      id: generateId("tok_"),
      grantId: grant.id,
      familyId,
      tokenType: "refresh",
      tokenHash: hashSecret(refreshToken),
      audience,
      expiresAt: new Date(refreshExpiry),
    },
  ]);

  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
    refresh_token: refreshToken,
    scope: grant.scopes.join(" "),
  };
}

export async function touchGrant(grantId: string, location: string | null) {
  await db
    .update(schema.agentGrants)
    .set({ lastUsedAt: new Date(), ...(location ? { lastUsedLocation: location } : {}) })
    .where(eq(schema.agentGrants.id, grantId));
}

async function revokeGrantInternal(grantId: string) {
  await db.update(schema.agentGrants).set({ revokedAt: new Date() }).where(eq(schema.agentGrants.id, grantId));
  await db.delete(schema.agentTokens).where(eq(schema.agentTokens.grantId, grantId));
}

const invalidGrant = (description: string) => new OAuthError("invalid_grant", description);

/** grant_type=authorization_code */
export async function exchangeAuthorizationCode(input: {
  code: string;
  codeVerifier: string;
  clientId: string;
  redirectUri: string;
  resource?: string | null;
  location: string | null;
}): Promise<TokenResponse> {
  await ensureDatabaseReady();
  if (!input.code || !input.codeVerifier || !input.clientId || !input.redirectUri) {
    throw new OAuthError("invalid_request", "code, code_verifier, client_id, and redirect_uri are required.");
  }
  const codeHash = hashSecret(input.code);

  // Atomically consume: only one exchange can ever win.
  const consumed = await db
    .update(schema.oauthPendingAuthorizations)
    .set({ status: "consumed" })
    .where(
      and(
        eq(schema.oauthPendingAuthorizations.codeHash, codeHash),
        eq(schema.oauthPendingAuthorizations.kind, "auth_code"),
        eq(schema.oauthPendingAuthorizations.status, "approved")
      )
    )
    .returning();

  if (consumed.length === 0) {
    const [previous] = await db
      .select()
      .from(schema.oauthPendingAuthorizations)
      .where(eq(schema.oauthPendingAuthorizations.codeHash, codeHash));
    if (previous?.status === "consumed") {
      // Replay: revoke everything issued from this code (RFC 6749 §4.1.2).
      await db.delete(schema.agentTokens).where(eq(schema.agentTokens.familyId, previous.id));
    }
    throw invalidGrant("Authorization code is invalid, expired, or already used.");
  }

  const pending = consumed[0];
  if (pending.expiresAt.getTime() <= Date.now()) throw invalidGrant("Authorization code has expired.");
  if (pending.clientId !== input.clientId) throw invalidGrant("Authorization code was issued to a different client.");
  if (pending.redirectUri !== input.redirectUri) throw invalidGrant("redirect_uri does not match the authorization request.");
  if (!pending.codeChallenge || !verifyPkceS256(input.codeVerifier, pending.codeChallenge)) {
    throw invalidGrant("PKCE verification failed.");
  }
  if (input.resource && normalizeResource(input.resource) !== pending.resource) {
    throw new OAuthError("invalid_target", "resource does not match the authorization request.");
  }
  if (!pending.grantId) throw invalidGrant("Authorization has no grant.");

  const [grant] = await db.select().from(schema.agentGrants).where(eq(schema.agentGrants.id, pending.grantId));
  if (!grant || !isGrantActive(grant)) throw invalidGrant("This agent connection is no longer active.");

  await touchGrant(grant.id, input.location);
  return issueTokenPair(grant, pending.id, pending.resource);
}

/** grant_type=refresh_token, with rotation and reuse detection. */
export async function refreshAccessToken(input: {
  refreshToken: string;
  clientId: string;
  resource?: string | null;
  location: string | null;
}): Promise<TokenResponse> {
  await ensureDatabaseReady();
  if (!input.refreshToken || !input.clientId) {
    throw new OAuthError("invalid_request", "refresh_token and client_id are required.");
  }
  const tokenHash = hashSecret(input.refreshToken);
  const [token] = await db
    .select()
    .from(schema.agentTokens)
    .where(and(eq(schema.agentTokens.tokenHash, tokenHash), eq(schema.agentTokens.tokenType, "refresh")));
  if (!token) throw invalidGrant("Refresh token is invalid.");

  const [grant] = await db.select().from(schema.agentGrants).where(eq(schema.agentGrants.id, token.grantId));
  if (!grant || grant.clientId !== input.clientId) throw invalidGrant("Refresh token was issued to a different client.");

  if (token.usedAt) {
    // Reuse of a rotated refresh token: assume theft, revoke the whole connection.
    await revokeGrantInternal(grant.id);
    throw invalidGrant("Refresh token was already used. This agent connection has been revoked for safety.");
  }
  if (token.expiresAt.getTime() <= Date.now()) throw invalidGrant("Refresh token has expired.");
  if (!isGrantActive(grant)) throw invalidGrant("This agent connection is no longer active.");
  if (input.resource && normalizeResource(input.resource) !== token.audience) {
    throw new OAuthError("invalid_target", "resource does not match the original authorization.");
  }

  const rotated = await db
    .update(schema.agentTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(schema.agentTokens.id, token.id), isNull(schema.agentTokens.usedAt)))
    .returning();
  if (rotated.length === 0) {
    await revokeGrantInternal(grant.id);
    throw invalidGrant("Refresh token was already used. This agent connection has been revoked for safety.");
  }

  // Old access tokens in this chain are superseded.
  await db
    .delete(schema.agentTokens)
    .where(and(eq(schema.agentTokens.familyId, token.familyId), eq(schema.agentTokens.tokenType, "access")));

  await touchGrant(grant.id, input.location);
  return issueTokenPair(grant, token.familyId, token.audience);
}

/** RFC 7009: revoking a refresh token ends its whole chain; an access token just itself. */
export async function revokeToken(rawToken: string, clientId?: string | null): Promise<void> {
  await ensureDatabaseReady();
  if (!rawToken) return;
  const [token] = await db
    .select()
    .from(schema.agentTokens)
    .where(eq(schema.agentTokens.tokenHash, hashSecret(rawToken)));
  if (!token) return;
  if (clientId) {
    const [grant] = await db.select().from(schema.agentGrants).where(eq(schema.agentGrants.id, token.grantId));
    if (grant && grant.clientId !== clientId) return; // not this client's token: silently ignore
  }
  if (token.tokenType === "refresh") {
    await db.delete(schema.agentTokens).where(eq(schema.agentTokens.familyId, token.familyId));
    // A client logging out (e.g. `keyzor logout`) ends the connection once no
    // other session of it remains, so it stops counting as a configured agent.
    const remaining = await db
      .select({ id: schema.agentTokens.id })
      .from(schema.agentTokens)
      .where(
        and(
          eq(schema.agentTokens.grantId, token.grantId),
          eq(schema.agentTokens.tokenType, "refresh"),
          isNull(schema.agentTokens.usedAt)
        )
      )
      .limit(1);
    if (remaining.length === 0) {
      await revokeGrantInternal(token.grantId);
    }
  } else {
    await db.delete(schema.agentTokens).where(eq(schema.agentTokens.id, token.id));
  }
}

export interface AgentTokenContext {
  userId: string;
  grantId: string;
  label: string;
  scopes: AgentScope[];
  allProjects: boolean;
  projectIds: string[];
}

/** Validates a kzat_ access token for the given audience. Used by /mcp and /api in Phase 2. */
export async function validateAccessToken(
  rawToken: string,
  audience: string,
  location: string | null = null
): Promise<AgentTokenContext | null> {
  await ensureDatabaseReady();
  if (!rawToken.startsWith(TOKEN_PREFIX.access)) return null;
  const [token] = await db
    .select()
    .from(schema.agentTokens)
    .where(and(eq(schema.agentTokens.tokenHash, hashSecret(rawToken)), eq(schema.agentTokens.tokenType, "access")));
  if (!token || token.expiresAt.getTime() <= Date.now()) return null;
  if (token.audience !== normalizeResource(audience)) return null;

  const [grant] = await db.select().from(schema.agentGrants).where(eq(schema.agentGrants.id, token.grantId));
  if (!grant || !isGrantActive(grant)) return null;

  const rows = await db
    .select({ projectId: schema.agentGrantProjects.projectId })
    .from(schema.agentGrantProjects)
    .where(eq(schema.agentGrantProjects.grantId, grant.id));

  await touchGrant(grant.id, location);
  return {
    userId: grant.userId,
    grantId: grant.id,
    label: grant.label,
    scopes: grant.scopes as AgentScope[],
    allProjects: grant.allProjects,
    projectIds: rows.map((r) => r.projectId),
  };
}

/** Drops long-expired tokens and stale pending authorizations. Cheap; run from the token endpoint. */
export async function cleanupExpiredOAuthRows(): Promise<void> {
  await ensureDatabaseReady();
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  await db.delete(schema.agentTokens).where(lt(schema.agentTokens.expiresAt, cutoff));
  await db.delete(schema.oauthPendingAuthorizations).where(lt(schema.oauthPendingAuthorizations.expiresAt, cutoff));
}

// ─── Connected agents management (session only) ─────────────────────────────

export interface ConnectedAgent {
  id: string;
  label: string;
  clientName: string;
  clientTrust: "unverified" | "domain" | "verified";
  scopes: string[];
  allProjects: boolean;
  projects: Array<{ id: string; name: string; slug: string }>;
  createdAt: string;
  lastUsedAt: string | null;
  lastUsedLocation: string | null;
  expiresAt: string;
  active: boolean;
}

export async function listConnectedAgents(userId: string): Promise<ConnectedAgent[]> {
  await ensureDatabaseReady();
  const grants = await db
    .select({ grant: schema.agentGrants, client: schema.oauthClients })
    .from(schema.agentGrants)
    .innerJoin(schema.oauthClients, eq(schema.agentGrants.clientId, schema.oauthClients.id))
    .where(and(eq(schema.agentGrants.userId, userId), isNull(schema.agentGrants.revokedAt)))
    .orderBy(desc(schema.agentGrants.createdAt));
  if (grants.length === 0) return [];

  const projectRows = await db
    .select({
      grantId: schema.agentGrantProjects.grantId,
      id: schema.projects.id,
      name: schema.projects.name,
      slug: schema.projects.slug,
    })
    .from(schema.agentGrantProjects)
    .innerJoin(schema.projects, eq(schema.agentGrantProjects.projectId, schema.projects.id))
    .where(inArray(schema.agentGrantProjects.grantId, grants.map((g) => g.grant.id)));

  return grants.map(({ grant, client }) => ({
    id: grant.id,
    label: grant.label,
    clientName: client.clientName,
    clientTrust: client.verified ? "verified" : client.registrationType === "cimd" ? "domain" : "unverified",
    scopes: grant.scopes,
    allProjects: grant.allProjects,
    projects: projectRows
      .filter((p) => p.grantId === grant.id)
      .map((p) => ({ id: p.id, name: p.name, slug: p.slug })),
    createdAt: grant.createdAt.toISOString(),
    lastUsedAt: grant.lastUsedAt?.toISOString() ?? null,
    lastUsedLocation: grant.lastUsedLocation,
    expiresAt: grant.expiresAt.toISOString(),
    active: isGrantActive(grant),
  }));
}

async function getOwnedGrant(userId: string, grantId: string): Promise<AgentGrant> {
  const [grant] = await db
    .select()
    .from(schema.agentGrants)
    .where(and(eq(schema.agentGrants.id, grantId), eq(schema.agentGrants.userId, userId)));
  if (!grant || grant.revokedAt) throw new OAuthError("not_found", "Agent connection not found.", 404);
  return grant;
}

export async function updateConnectedAgent(
  userId: string,
  grantId: string,
  patch: { label?: string; scopes?: string[]; allProjects?: boolean; projectIds?: string[] }
): Promise<void> {
  await ensureDatabaseReady();
  const current = await getOwnedGrant(userId, grantId);

  // Validate the resulting project coverage before writing anything.
  let nextProjectIds: string[] | null = null;
  if (patch.projectIds !== undefined || patch.allProjects !== undefined) {
    const allProjects = patch.allProjects ?? current.allProjects;
    if (patch.projectIds !== undefined) {
      const accessible = new Set((await getAccessibleProjects(userId)).map((p) => p.id));
      nextProjectIds = Array.from(new Set(patch.projectIds)).filter((id) => accessible.has(id));
    }
    const effectiveIds =
      nextProjectIds ??
      (
        await db
          .select({ projectId: schema.agentGrantProjects.projectId })
          .from(schema.agentGrantProjects)
          .where(eq(schema.agentGrantProjects.grantId, grantId))
      ).map((r) => r.projectId);
    if (!allProjects && effectiveIds.length === 0) {
      throw new OAuthError("invalid_request", "Choose at least one project, or all projects.");
    }
  }

  const set: Partial<typeof schema.agentGrants.$inferInsert> = {};
  if (patch.label !== undefined) {
    const label = patch.label.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 100);
    if (!label) throw new OAuthError("invalid_request", "Label cannot be empty.");
    set.label = label;
  }
  if (patch.scopes !== undefined) {
    const scopes = Array.from(new Set(patch.scopes)).filter((s) => (ALL_AGENT_SCOPES as string[]).includes(s));
    if (scopes.length === 0) throw new OAuthError("invalid_scope", "Choose at least one permission.");
    set.scopes = scopes;
  }
  if (patch.allProjects !== undefined) set.allProjects = patch.allProjects;
  if (Object.keys(set).length > 0) {
    await db.update(schema.agentGrants).set(set).where(eq(schema.agentGrants.id, grantId));
  }

  if (nextProjectIds !== null) {
    await db.delete(schema.agentGrantProjects).where(eq(schema.agentGrantProjects.grantId, grantId));
    if (nextProjectIds.length > 0) {
      await db
        .insert(schema.agentGrantProjects)
        .values(nextProjectIds.map((projectId) => ({ grantId, projectId })));
    }
  }
}

export async function revokeConnectedAgent(userId: string, grantId: string): Promise<void> {
  await ensureDatabaseReady();
  await getOwnedGrant(userId, grantId);
  await revokeGrantInternal(grantId);
}

