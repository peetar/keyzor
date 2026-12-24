/**
 * Agent auth v2, Phase 1: authorization server end to end against an in-memory
 * PGlite database (see vitest.config.ts). Covers the spec §11 security checklist
 * items that Phase 1 implements.
 */
import crypto from "crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, ensureDatabaseReady } from "@/db";
import * as schema from "@/db/schema";
import { createProject } from "@/lib/services/lifecycle-service";
import { isGrantActive, approveAuthorization, getConsentDefaults, validateAuthorizeRequest, validateAccessToken, updateConnectedAgent, revokeConnectedAgent, listConnectedAgents } from "@/lib/oauth/service";
import { registerDynamicClient, resolveClient } from "@/lib/oauth/clients";
import { verifyPkceS256 } from "@/lib/oauth/crypto";
import { redirectUriMatches } from "@/lib/oauth/redirect-uris";
import { sanitizeCallbackUrl } from "@/lib/oauth/config";
import { POST as registerRoute } from "@/app/oauth/register/route";
import { POST as tokenRoute } from "@/app/oauth/token/route";
import { POST as revokeRoute } from "@/app/oauth/revoke/route";
import { GET as asMetadataRoute } from "@/app/.well-known/oauth-authorization-server/route";
import { GET as prmRoute } from "@/app/.well-known/oauth-protected-resource/mcp/route";

const BASE = "https://keyzor.test";
const MCP = `${BASE}/mcp`;
const API = `${BASE}/api`;
const REDIRECT = "http://127.0.0.1:43210/callback";

let alice: string;
let bob: string;
let aliceProject: string;
let aliceProject2: string;
let bobProject: string;

function pkce() {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function addUser(id: string, email: string) {
  await db.insert(schema.users).values({ id, email, name: id, provider: "github" });
  return id;
}

async function registerClient(name = "Claude Code", redirect = REDIRECT) {
  const res = await registerRoute(
    new Request(`${BASE}/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_name: name, redirect_uris: [redirect], token_endpoint_auth_method: "none" }),
    })
  );
  expect(res.status).toBe(201);
  return (await res.json()).client_id as string;
}

function authorizeParams(clientId: string, challenge: string, extra: Record<string, string> = {}) {
  return new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: MCP,
    state: "xyz-state",
    ...extra,
  });
}

async function consent(
  userId: string,
  clientId: string,
  challenge: string,
  opts: { projectIds?: string[]; allProjects?: boolean; createPersonalProject?: boolean; label?: string; redirectUri?: string } = {}
) {
  const params = authorizeParams(clientId, challenge, opts.redirectUri ? { redirect_uri: opts.redirectUri } : {});
  const v = await validateAuthorizeRequest(params, BASE);
  if (!v.ok) throw new Error(`authorize invalid: ${v.description}`);
  const redirectTo = await approveAuthorization({
    userId,
    request: v.request,
    baseUrl: BASE,
    scopes: v.request.scopes,
    allProjects: opts.allProjects ?? false,
    projectIds: opts.projectIds ?? [aliceProject],
    createPersonalProject: opts.createPersonalProject,
    label: opts.label ?? "Claude Code (test laptop)",
  });
  return new URL(redirectTo);
}

async function token(body: Record<string, string>) {
  const res = await tokenRoute(
    new Request(`${BASE}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body).toString(),
    })
  );
  return { status: res.status, json: await res.json(), headers: res.headers };
}

async function fullAuth(userId = alice, opts: Parameters<typeof consent>[3] = {}) {
  const clientId = await registerClient();
  const { verifier, challenge } = pkce();
  const redirect = await consent(userId, clientId, challenge, opts);
  const code = redirect.searchParams.get("code")!;
  const res = await token({
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    client_id: clientId,
    redirect_uri: opts.redirectUri ?? REDIRECT,
    resource: MCP,
  });
  expect(res.status).toBe(200);
  return { clientId, code, verifier, tokens: res.json };
}

beforeAll(async () => {
  await ensureDatabaseReady();
  alice = await addUser("usr_alice", "alice@keyzor.test");
  bob = await addUser("usr_bob", "bob@keyzor.test");
  aliceProject = (await createProject({ name: "Alpha", ownerId: alice })).id;
  aliceProject2 = (await createProject({ name: "Beta", ownerId: alice })).id;
  bobProject = (await createProject({ name: "Bobs Thing", ownerId: bob })).id;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("primitives", () => {
  it("verifies PKCE S256 against a known-answer pair", () => {
    expect(
      verifyPkceS256("dBjftJeZ4CVP-mJ92K1oUeoAGwuBRFXQ1BAjxvdW4tM", "EaEYPapHkf1XgYWG-MTlbKusBm0ywws32TXeH3OwasI")
    ).toBe(true);
    expect(verifyPkceS256("dBjftJeZ4CVP-mJ92K1oUeoAGwuBRFXQ1BAjxvdW4tX", "EaEYPapHkf1XgYWG-MTlbKusBm0ywws32TXeH3OwasI")).toBe(false);
    expect(verifyPkceS256("short", "EaEYPapHkf1XgYWG-MTlbKusBm0ywws32TXeH3OwasI")).toBe(false);
  });

  it("matches loopback redirect URIs on any port but nothing else loosely", () => {
    expect(redirectUriMatches("http://127.0.0.1:1234/cb", "http://127.0.0.1:9999/cb")).toBe(true);
    expect(redirectUriMatches("http://127.0.0.1:1234/cb", "http://127.0.0.1:9999/other")).toBe(false);
    expect(redirectUriMatches("http://127.0.0.1/cb", "http://localhost:9999/cb")).toBe(false);
    expect(redirectUriMatches("https://app.example/cb", "https://app.example/cb")).toBe(true);
    expect(redirectUriMatches("https://app.example/cb", "https://app.example:444/cb")).toBe(false);
  });

  it("only allows same-origin relative login callbacks", () => {
    expect(sanitizeCallbackUrl("/oauth/authorize?x=1")).toBe("/oauth/authorize?x=1");
    expect(sanitizeCallbackUrl("https://evil.example")).toBe("/");
    expect(sanitizeCallbackUrl("//evil.example")).toBe("/");
    expect(sanitizeCallbackUrl("/\\evil.example")).toBe("/");
    expect(sanitizeCallbackUrl(undefined)).toBe("/");
  });
});

describe("metadata", () => {
  it("publishes RFC 8414 and RFC 9728 documents", async () => {
    const as = await (await asMetadataRoute(new Request(`${BASE}/.well-known/oauth-authorization-server`))).json();
    expect(as.issuer).toBe(BASE);
    expect(as.code_challenge_methods_supported).toEqual(["S256"]);
    expect(as.token_endpoint_auth_methods_supported).toEqual(["none"]);
    const prm = await (await prmRoute(new Request(`${BASE}/.well-known/oauth-protected-resource/mcp`))).json();
    expect(prm.resource).toBe(MCP);
    expect(prm.authorization_servers).toEqual([BASE]);
  });
});

describe("client registration (trust tiers)", () => {
  it("rejects non-loopback redirect URIs for self-registered clients", async () => {
    await expect(
      registerDynamicClient({ client_name: "Evil", redirect_uris: ["https://evil.example/cb"] })
    ).rejects.toMatchObject({ code: "invalid_redirect_uri" });
    const res = await registerRoute(
      new Request(`${BASE}/oauth/register`, {
        method: "POST",
        body: JSON.stringify({ client_name: "Evil", redirect_uris: ["https://evil.example/cb"] }),
      })
    );
    expect(res.status).toBe(400);
  });

  it("lets self-registered clients use Antigravity's published callbacks, matched exactly", async () => {
    for (const uri of ["https://antigravity.google/oauth-callback", "https://antigravity.google.com/oauth/callback"]) {
      const client = await registerDynamicClient({ client_name: "Google Antigravity", redirect_uris: [uri] });
      expect(client).toMatchObject({ redirectUris: [uri], verified: false });
      const { challenge } = pkce();
      expect((await validateAuthorizeRequest(authorizeParams(client.id, challenge, { redirect_uri: uri }), BASE)).ok).toBe(true);
    }
    for (const uri of [
      "https://antigravity.google/oauth-callback?next=https://evil.example",
      "https://antigravity.google/oauth-callback/",
      "https://antigravity.google/other",
      "http://antigravity.google/oauth-callback",
      "https://antigravity.google.evil.example/oauth-callback",
    ]) {
      await expect(registerDynamicClient({ redirect_uris: [uri] })).rejects.toMatchObject({ code: "invalid_redirect_uri" });
    }
  });

  it("rejects confidential-client auth methods", async () => {
    await expect(
      registerDynamicClient({ redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_basic" })
    ).rejects.toMatchObject({ code: "invalid_client_metadata" });
  });

  it("accepts a Client ID Metadata Document with same-host https redirects", async () => {
    const clientId = "https://agent.example.com/oauth/client.json";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            client_id: clientId,
            client_name: "Hosted Agent",
            redirect_uris: ["https://agent.example.com/callback", "http://127.0.0.1/cb"],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
    );
    const client = await resolveClient(clientId);
    expect(client?.registrationType).toBe("cimd");
    expect(client?.clientName).toBe("Hosted Agent");
  });

  it("rejects a metadata document whose redirect points at another host", async () => {
    const clientId = "https://agent2.example.com/client.json";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ client_id: clientId, redirect_uris: ["https://evil.example/cb"] }), { status: 200 })
      )
    );
    await expect(resolveClient(clientId)).rejects.toMatchObject({ code: "invalid_client" });
  });

  it("rejects a metadata document whose client_id doesn't match its URL", async () => {
    const clientId = "https://agent3.example.com/client.json";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ client_id: "https://other.example/x", redirect_uris: ["http://127.0.0.1/cb"] }), { status: 200 })
      )
    );
    await expect(resolveClient(clientId)).rejects.toMatchObject({ code: "invalid_client" });
  });
});

describe("authorization request validation", () => {
  it("never redirects for unknown clients or unregistered redirect URIs", async () => {
    const { challenge } = pkce();
    const unknown = await validateAuthorizeRequest(authorizeParams("kzc_nope", challenge), BASE);
    expect(unknown).toMatchObject({ ok: false, redirectTo: null, error: "invalid_client" });

    const clientId = await registerClient();
    const badRedirect = await validateAuthorizeRequest(
      authorizeParams(clientId, challenge, { redirect_uri: "http://127.0.0.1:1/elsewhere" }),
      BASE
    );
    expect(badRedirect).toMatchObject({ ok: false, redirectTo: null });
  });

  it("redirects protocol errors back to the client with state and iss", async () => {
    const clientId = await registerClient();
    const noPkce = await validateAuthorizeRequest(
      authorizeParams(clientId, "", { code_challenge_method: "plain" }),
      BASE
    );
    expect(noPkce.ok).toBe(false);
    const url = new URL((noPkce as { redirectTo: string }).redirectTo);
    expect(url.searchParams.get("error")).toBe("invalid_request");
    expect(url.searchParams.get("state")).toBe("xyz-state");
    expect(url.searchParams.get("iss")).toBe(BASE);

    const { challenge } = pkce();
    const badResource = await validateAuthorizeRequest(
      authorizeParams(clientId, challenge, { resource: "https://evil.example/mcp" }),
      BASE
    );
    expect(new URL((badResource as { redirectTo: string }).redirectTo).searchParams.get("error")).toBe("invalid_target");
  });

  it("defaults a missing resource to the MCP audience", async () => {
    const clientId = await registerClient();
    const { challenge } = pkce();
    const params = authorizeParams(clientId, challenge);
    params.delete("resource");
    const v = await validateAuthorizeRequest(params, BASE);
    expect(v.ok && v.request.resource).toBe(MCP);
  });

  it("accepts loopback redirects on a different port than registered", async () => {
    const clientId = await registerClient();
    const { challenge } = pkce();
    const v = await validateAuthorizeRequest(
      authorizeParams(clientId, challenge, { redirect_uri: "http://127.0.0.1:55555/callback" }),
      BASE
    );
    expect(v.ok).toBe(true);
  });
});

describe("authorization code + PKCE + refresh rotation", () => {
  it("completes the full flow and issues audience-bound tokens", async () => {
    const { tokens } = await fullAuth();
    expect(tokens.token_type).toBe("Bearer");
    expect(tokens.access_token).toMatch(/^kzat_/);
    expect(tokens.refresh_token).toMatch(/^kzrt_/);
    expect(tokens.expires_in).toBe(3600);

    const ctx = await validateAccessToken(tokens.access_token, MCP);
    expect(ctx).toMatchObject({ userId: alice, allProjects: false, projectIds: [aliceProject] });
    expect(await validateAccessToken(tokens.access_token, API)).toBeNull();
  });

  it("returns state and iss on the consent redirect", async () => {
    const clientId = await registerClient();
    const { challenge } = pkce();
    const redirect = await consent(alice, clientId, challenge);
    expect(redirect.origin + redirect.pathname).toBe(REDIRECT);
    expect(redirect.searchParams.get("state")).toBe("xyz-state");
    expect(redirect.searchParams.get("iss")).toBe(BASE);
    expect(redirect.searchParams.get("code")).toMatch(/^kzac_/);
  });

  it("stores only hashes of tokens and codes", async () => {
    const { tokens, code } = await fullAuth();
    const raw = JSON.stringify(await db.select().from(schema.agentTokens));
    const pending = JSON.stringify(await db.select().from(schema.oauthPendingAuthorizations));
    expect(raw).not.toContain(tokens.access_token);
    expect(raw).not.toContain(tokens.refresh_token);
    expect(pending).not.toContain(code);
  });

  it("rejects a wrong PKCE verifier", async () => {
    const clientId = await registerClient();
    const { challenge } = pkce();
    const redirect = await consent(alice, clientId, challenge);
    const res = await token({
      grant_type: "authorization_code",
      code: redirect.searchParams.get("code")!,
      code_verifier: pkce().verifier,
      client_id: clientId,
      redirect_uri: REDIRECT,
    });
    expect(res.status).toBe(400);
    expect(res.json.error).toBe("invalid_grant");
  });

  it("treats code replay as an attack and revokes the tokens it issued", async () => {
    const { clientId, code, verifier, tokens } = await fullAuth();
    const replay = await token({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: REDIRECT,
    });
    expect(replay.json.error).toBe("invalid_grant");
    expect(await validateAccessToken(tokens.access_token, MCP)).toBeNull();
  });

  it("rotates refresh tokens and detects reuse by revoking the whole connection", async () => {
    const { clientId, tokens } = await fullAuth();
    const first = await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId });
    expect(first.status).toBe(200);
    expect(first.json.refresh_token).not.toBe(tokens.refresh_token);
    expect(first.headers.get("cache-control")).toContain("no-store");
    // The superseded access token stops working; the new one works.
    expect(await validateAccessToken(tokens.access_token, MCP)).toBeNull();
    expect(await validateAccessToken(first.json.access_token, MCP)).not.toBeNull();

    // Presenting the old refresh token again = theft signal.
    const reuse = await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId });
    expect(reuse.json.error).toBe("invalid_grant");
    expect(await validateAccessToken(first.json.access_token, MCP)).toBeNull();
    const afterRevoke = await token({ grant_type: "refresh_token", refresh_token: first.json.refresh_token, client_id: clientId });
    expect(afterRevoke.json.error).toBe("invalid_grant");
  });

  it("rejects refresh by a different client", async () => {
    const { tokens } = await fullAuth();
    const other = await registerClient("Other");
    const res = await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: other });
    expect(res.json.error).toBe("invalid_grant");
  });

  it("rejects unsupported grant types", async () => {
    const res = await token({ grant_type: "password", username: "a", password: "b" });
    expect(res.json.error).toBe("unsupported_grant_type");
  });
});

describe("revocation", () => {
  it("revoking a refresh token ends its whole chain", async () => {
    const { clientId, tokens } = await fullAuth();
    const res = await revokeRoute(
      new Request(`${BASE}/oauth/revoke`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: tokens.refresh_token, client_id: clientId }).toString(),
      })
    );
    expect(res.status).toBe(200);
    expect(await validateAccessToken(tokens.access_token, MCP)).toBeNull();
  });

  it("answers 200 for unknown tokens (no probing)", async () => {
    const res = await revokeRoute(
      new Request(`${BASE}/oauth/revoke`, { method: "POST", body: "token=kzrt_doesnotexist" })
    );
    expect(res.status).toBe(200);
  });
});

describe("consent rules", () => {
  it("never grants projects the user can't access", async () => {
    const clientId = await registerClient();
    const { challenge } = pkce();
    await expect(consent(alice, clientId, challenge, { projectIds: [bobProject] })).rejects.toMatchObject({
      code: "invalid_request",
    });
  });

  it("pre-selects the user's only project, or nothing when there are several", async () => {
    const solo = await addUser("usr_solo", "solo@keyzor.test");
    const soloProject = (await createProject({ name: "Solo", ownerId: solo })).id;
    const clientId = await registerClient();
    expect((await getConsentDefaults(solo, clientId)).selectedProjectIds).toEqual([soloProject]);
    expect((await getConsentDefaults(alice, clientId)).selectedProjectIds).toEqual([]);
  });

  it("creates a new user's personal project and grants only that", async () => {
    const newbie = await addUser("usr_newbie", "newbie@keyzor.test");
    const clientId = (await registerDynamicClient({ redirect_uris: [REDIRECT] })).id;
    expect((await getConsentDefaults(newbie, clientId)).personalProject).toEqual({ checked: true });

    await consent(newbie, clientId, pkce().challenge, { projectIds: [], createPersonalProject: true });
    const owned = await db.select().from(schema.projects).where(eq(schema.projects.ownerId, newbie));
    expect(owned).toHaveLength(1);
    expect(owned[0]).toMatchObject({ name: "Personal", slug: "personal", type: "kpp", shareEnabled: false });
    expect(await getConsentDefaults(newbie, clientId)).toMatchObject({
      personalProject: null,
      selectedProjectIds: [owned[0].id],
      allProjects: false,
    });

    // A stale tab submitting the ticked box again doesn't make a second one.
    await consent(newbie, clientId, pkce().challenge, { projectIds: [], createPersonalProject: true });
    expect(await db.select().from(schema.projects).where(eq(schema.projects.ownerId, newbie))).toHaveLength(1);
  });

  it("offers the personal project unticked to people with projects, and copes with a taken name", async () => {
    const clientId = (await registerDynamicClient({ redirect_uris: [REDIRECT] })).id;
    expect((await getConsentDefaults(alice, clientId)).personalProject).toEqual({ checked: false });

    const taken = await addUser("usr_taken", "taken@keyzor.test");
    const software = await createProject({ name: "Personal", ownerId: taken });
    await consent(taken, clientId, pkce().challenge, { projectIds: [software.id], createPersonalProject: true });
    const kpps = (await db.select().from(schema.projects).where(eq(schema.projects.ownerId, taken))).filter((p) => p.type === "kpp");
    expect(kpps).toMatchObject([{ name: "Personal to-dos" }]);
    expect((await getConsentDefaults(taken, clientId)).selectedProjectIds.sort()).toEqual([software.id, kpps[0].id].sort());
  });

  it("creates nothing when the approval itself is invalid", async () => {
    const nobody = await addUser("usr_nobody", "nobody@keyzor.test");
    const clientId = (await registerDynamicClient({ redirect_uris: [REDIRECT] })).id;
    await expect(consent(nobody, clientId, pkce().challenge, { projectIds: [] })).rejects.toMatchObject({ code: "invalid_request" });
    expect(await db.select().from(schema.projects).where(eq(schema.projects.ownerId, nobody))).toHaveLength(0);
  });

  it("pre-selects the 'connecting from' project hint while it's fresh", async () => {
    const clientId = await registerClient();
    await db
      .update(schema.users)
      .set({ pendingConnectProjectId: aliceProject2, pendingConnectExpiresAt: new Date(Date.now() + 60_000) })
      .where(eq(schema.users.id, alice));
    expect((await getConsentDefaults(alice, clientId)).selectedProjectIds).toEqual([aliceProject2]);

    await db
      .update(schema.users)
      .set({ pendingConnectExpiresAt: new Date(Date.now() - 1) })
      .where(eq(schema.users.id, alice));
    expect((await getConsentDefaults(alice, clientId)).selectedProjectIds).toEqual([]);
  });

  it("reconnecting the same client updates the grant in place and pre-fills it", async () => {
    const clientId = await registerClient();
    const p1 = pkce();
    await consent(alice, clientId, p1.challenge, { projectIds: [aliceProject2], label: "First label" });
    const [first] = await db.select().from(schema.agentGrants).where(eq(schema.agentGrants.clientId, clientId));

    const defaults = await getConsentDefaults(alice, clientId);
    expect(defaults).toMatchObject({ isReconnect: true, selectedProjectIds: [aliceProject2], label: "First label" });

    const p2 = pkce();
    await consent(alice, clientId, p2.challenge, { allProjects: true, label: "Second label" });
    const grants = await db.select().from(schema.agentGrants).where(eq(schema.agentGrants.clientId, clientId));
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ id: first.id, allProjects: true, label: "Second label" });
  });
});

describe("grant lifetime", () => {
  it("expires after 90 idle days or at the 1-year hard cap", () => {
    const now = new Date();
    const base = {
      id: "g",
      userId: "u",
      clientId: "c",
      label: "l",
      scopes: [],
      allProjects: false,
      lastUsedLocation: null,
      revokedAt: null,
    };
    const day = 24 * 60 * 60 * 1000;
    expect(isGrantActive({ ...base, createdAt: now, lastUsedAt: now, expiresAt: new Date(now.getTime() + day) })).toBe(true);
    expect(
      isGrantActive({ ...base, createdAt: new Date(now.getTime() - 100 * day), lastUsedAt: new Date(now.getTime() - 91 * day), expiresAt: new Date(now.getTime() + day) })
    ).toBe(false);
    expect(isGrantActive({ ...base, createdAt: now, lastUsedAt: now, expiresAt: new Date(now.getTime() - 1) })).toBe(false);
    expect(isGrantActive({ ...base, createdAt: now, lastUsedAt: now, expiresAt: new Date(now.getTime() + day), revokedAt: now })).toBe(false);
  });
});

describe("connected agents management", () => {
  it("lists, edits, and revokes; other users can't touch the grant", async () => {
    const { tokens } = await fullAuth(alice, { label: "Manage me" });
    const agent = (await listConnectedAgents(alice)).find((a) => a.label === "Manage me")!;
    expect(agent.projects.map((p) => p.id)).toEqual([aliceProject]);

    await expect(updateConnectedAgent(alice, agent.id, { allProjects: false, projectIds: [] })).rejects.toMatchObject({
      code: "invalid_request",
    });
    await updateConnectedAgent(alice, agent.id, { projectIds: [aliceProject, aliceProject2] });
    expect((await validateAccessToken(tokens.access_token, MCP))?.projectIds.sort()).toEqual(
      [aliceProject, aliceProject2].sort()
    );

    await expect(revokeConnectedAgent(bob, agent.id)).rejects.toMatchObject({ status: 404 });
    await revokeConnectedAgent(alice, agent.id);
    expect(await validateAccessToken(tokens.access_token, MCP)).toBeNull();
    expect((await listConnectedAgents(alice)).some((a) => a.id === agent.id)).toBe(false);
  });
});
