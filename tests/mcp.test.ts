/**
 * Agent auth v2, Phase 2: MCP server, agent tokens on the REST API, attribution,
 * Agents panel data, and the v3 skill. In-memory PGlite (see vitest.config.ts).
 */
import crypto from "crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, ensureDatabaseReady } from "@/db";
import * as schema from "@/db/schema";
import { createProject } from "@/lib/services/lifecycle-service";
import { registerDynamicClient } from "@/lib/oauth/clients";
import {
  approveAuthorization,
  exchangeAuthorizationCode,
  revokeConnectedAgent,
  validateAuthorizeRequest,
} from "@/lib/oauth/service";
import type { AgentScope } from "@/lib/oauth/config";
import { addProjectToAgent, getProjectAgents, markAgentNudgeSeen } from "@/lib/oauth/project-agents";
import { KEYZOR_SKILL_VERSION } from "@/lib/api/skill-version";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";
import { POST as mcpPost, GET as mcpGet } from "@/app/mcp/route";
import { GET as listProjectsRoute } from "@/app/api/v1/projects/route";
import { GET as projectRoute } from "@/app/api/v1/projects/[projectSlug]/route";
import { POST as createFeatureRoute } from "@/app/api/v1/projects/[projectSlug]/features/route";
import { GET as invitesRoute } from "@/app/api/v1/projects/[projectSlug]/invites/route";
import { GET as helloRoute } from "@/app/hello/route";

const BASE = "https://keyzor.test";
const MCP = `${BASE}/mcp`;
const API = `${BASE}/api`;
const REDIRECT = "http://127.0.0.1:43210/callback";
const DEFAULT_SCOPES: AgentScope[] = ["projects:read", "features:read", "features:write", "docs:read", "docs:write"];

let alice: string;
let bob: string;
let alpha: { id: string; slug: string };
let beta: { id: string; slug: string };

async function connect(
  userId: string,
  opts: { projectIds?: string[]; allProjects?: boolean; scopes?: AgentScope[]; resource?: string; label?: string } = {}
) {
  const client = await registerDynamicClient({ client_name: "Test Agent", redirect_uris: [REDIRECT] });
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const resource = opts.resource ?? MCP;
  const v = await validateAuthorizeRequest(
    new URLSearchParams({
      response_type: "code",
      client_id: client.id,
      redirect_uri: REDIRECT,
      code_challenge: challenge,
      code_challenge_method: "S256",
      resource,
    }),
    BASE
  );
  if (!v.ok) throw new Error(v.description);
  const redirect = new URL(
    await approveAuthorization({
      userId,
      request: v.request,
      baseUrl: BASE,
      scopes: opts.scopes ?? DEFAULT_SCOPES,
      allProjects: opts.allProjects ?? false,
      projectIds: opts.projectIds ?? [alpha.id],
      label: opts.label ?? "Claude Code (laptop)",
    })
  );
  const tokens = await exchangeAuthorizationCode({
    code: redirect.searchParams.get("code")!,
    codeVerifier: verifier,
    clientId: client.id,
    redirectUri: REDIRECT,
    resource,
    location: null,
  });
  const [grant] = await db
    .select()
    .from(schema.agentGrants)
    .where(eq(schema.agentGrants.clientId, client.id));
  return { token: tokens.access_token, grantId: grant.id };
}

let rpcId = 0;
async function rpc(token: string | null, method: string, params?: Record<string, unknown>) {
  const res = await mcpPost(
    new Request(MCP, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    })
  );
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

async function callTool(token: string, name: string, args: Record<string, unknown> = {}) {
  const r = await rpc(token, "tools/call", { name, arguments: args });
  expect(r.status).toBe(200);
  const result = r.body.result;
  return {
    isError: !!result.isError,
    text: result.content[0].text as string,
    data: result.structuredContent as Record<string, unknown> | undefined,
  };
}

function api(path: string, token: string | null, init: RequestInit = {}) {
  return new Request(`${BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers || {}) },
  });
}

beforeAll(async () => {
  await ensureDatabaseReady();
  await db.insert(schema.users).values([
    { id: "usr_alice", email: "alice@keyzor.test", name: "Alice", provider: "github" },
    { id: "usr_bob", email: "bob@keyzor.test", name: "Bob", provider: "github" },
  ]);
  alice = "usr_alice";
  bob = "usr_bob";
  const a = await createProject({ name: "Alpha", ownerId: alice });
  const b = await createProject({ name: "Beta", ownerId: alice });
  alpha = { id: a.id, slug: a.slug };
  beta = { id: b.id, slug: b.slug };
});

describe("MCP transport and auth", () => {
  it("challenges unauthenticated requests with RFC 9728 resource metadata", async () => {
    const r = await rpc(null, "initialize", {});
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain(
      `resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`
    );
  });

  it("refuses legacy API keys and tokens minted for the REST API", async () => {
    const key = await insertLegacyKey(alice);
    expect((await rpc(key, "initialize", {})).status).toBe(401);
    const { token } = await connect(alice, { resource: API });
    expect((await rpc(token, "initialize", {})).status).toBe(401);
  });

  it("initializes, negotiates the protocol version, and ships the behavior rules", async () => {
    const { token } = await connect(alice);
    const r = await rpc(token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    expect(r.body.result.protocolVersion).toBe("2025-06-18");
    expect(r.body.result.serverInfo.name).toBe("keyzor");
    expect(r.body.result.instructions).toContain("Would you like me to update the KEYZOR flowchart?");
    const unknown = await rpc(token, "initialize", { protocolVersion: "1999-01-01" });
    expect(unknown.body.result.protocolVersion).toBe("2025-11-25");
  });

  it("accepts notifications with 202 and rejects GET streams with 405", async () => {
    const { token } = await connect(alice);
    const res = await mcpPost(
      new Request(MCP, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      })
    );
    expect(res.status).toBe(202);
    expect((await mcpGet()).status).toBe(405);
  });

  it("returns JSON-RPC errors for unknown methods", async () => {
    const { token } = await connect(alice);
    const r = await rpc(token, "bogus/method");
    expect(r.body.error.code).toBe(-32601);
  });
});

describe("MCP tools", () => {
  it("hides tools whose permission wasn't granted", async () => {
    const { token } = await connect(alice, { scopes: ["projects:read", "features:read"] });
    const names = (await rpc(token, "tools/list")).body.result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("list_features");
    expect(names).not.toContain("update_feature");
    expect(names).not.toContain("create_project");
    const denied = await callTool(token, "create_feature", { project: alpha.slug, title: "Nope" });
    expect(denied.isError).toBe(true);
    expect(denied.text).toContain("features:write");
  });

  it("only lists and opens projects the connection covers", async () => {
    const { token } = await connect(alice, { projectIds: [alpha.id] });
    const list = await callTool(token, "list_projects");
    const slugs = (list.data!.projects as Array<{ slug: string }>).map((p) => p.slug);
    expect(slugs).toEqual([alpha.slug]);
    const blocked = await callTool(token, "list_features", { project: beta.slug });
    expect(blocked.isError).toBe(true);
    expect(blocked.text).toContain("isn't allowed");
  });

  it("creates and updates features, attributing them to the user via the agent", async () => {
    const { token, grantId } = await connect(alice, { label: "Claude Code (attrib)" });
    const created = await callTool(token, "create_feature", {
      project: alpha.slug,
      title: "Login flow",
      currentOwner: "Alice",
      notes: "Scoped with the CEO",
    });
    expect(created.isError).toBe(false);
    const featureId = (created.data!.feature as { id: string }).id;
    expect(created.data!.agent_guidance).toBeDefined();

    const advanced = await callTool(token, "update_feature", { feature: featureId, action: "advance" });
    expect(advanced.isError).toBe(false);
    expect((advanced.data!.feature as { percent_complete: number }).percent_complete).toBeGreaterThan(0);

    const logs = await db
      .select()
      .from(schema.activityLogs)
      .where(and(eq(schema.activityLogs.featureId, featureId), eq(schema.activityLogs.grantId, grantId)));
    expect(logs.length).toBe(2);
    expect(logs.every((l) => l.actorUserId === alice && l.actorType === "agent")).toBe(true);
    expect(logs[0].actorName).toBe("Alice via Claude Code (attrib)");
  });

  it("uploads and reads hosted docs", async () => {
    const { token } = await connect(alice);
    const f = await callTool(token, "create_feature", { project: alpha.slug, title: "Docs feature" });
    const featureId = (f.data!.feature as { id: string }).id;
    const up = await callTool(token, "upload_doc", { feature: featureId, filename: "design.md", content: "# Design\n\nHello" });
    expect(up.isError).toBe(false);
    const docs = up.data!.hosted_docs as Array<{ documentId: string }>;
    expect(docs.length).toBe(1);
    const read = await callTool(token, "get_doc", { doc_id: docs[0].documentId });
    expect((read.data!.document as { content: string }).content).toContain("# Design");
  });

  it("adds projects an agent creates to its connection", async () => {
    const { token, grantId } = await connect(alice, { scopes: [...DEFAULT_SCOPES, "projects:create"] });
    const res = await callTool(token, "create_project", { name: "Agent Made" });
    expect(res.isError).toBe(false);
    const newId = (res.data!.project as { id: string }).id;
    const rows = await db.select().from(schema.agentGrantProjects).where(eq(schema.agentGrantProjects.grantId, grantId));
    expect(rows.map((r) => r.projectId)).toContain(newId);
    const list = await callTool(token, "list_features", { project: newId });
    expect(list.isError).toBe(false);
  });

  it("stops working within one request after the user revokes it", async () => {
    const { token, grantId } = await connect(alice);
    expect((await callTool(token, "whoami")).isError).toBe(false);
    await revokeConnectedAgent(alice, grantId);
    expect((await rpc(token, "tools/list")).status).toBe(401);
  });

  it("loses access when the user is removed from the project", async () => {
    await db.insert(schema.projectCollaborators).values({ id: "col_bob_alpha", projectId: alpha.id, userId: bob });
    const { token } = await connect(bob, { projectIds: [alpha.id] });
    expect((await callTool(token, "list_features", { project: alpha.id })).isError).toBe(false);
    await db.delete(schema.projectCollaborators).where(eq(schema.projectCollaborators.id, "col_bob_alpha"));
    const after = await callTool(token, "list_features", { project: alpha.id });
    expect(after.isError).toBe(true);
    expect(after.text).toContain("Access denied");
  });
});

describe("agent tokens on the REST API", () => {
  it("accepts API-audience tokens on agent routes and filters projects", async () => {
    const { token } = await connect(alice, { resource: API, projectIds: [alpha.id] });
    const res = await listProjectsRoute(api("/api/v1/projects", token));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.projects.map((p: { id: string }) => p.id)).toEqual([alpha.id]);
  });

  it("rejects MCP-audience tokens on the REST API", async () => {
    const { token } = await connect(alice);
    expect((await listProjectsRoute(api("/api/v1/projects", token))).status).toBe(401);
  });

  it("never exposes owner-admin routes or data to agent tokens", async () => {
    const { token } = await connect(alice, { resource: API });
    const invites = await invitesRoute(api(`/api/v1/projects/${alpha.slug}/invites`, token), {
      params: Promise.resolve({ projectSlug: alpha.slug }),
    });
    expect(invites.status).toBe(401);

    const project = await projectRoute(api(`/api/v1/projects/${alpha.id}`, token), {
      params: Promise.resolve({ projectSlug: alpha.id }),
    });
    const json = await project.json();
    expect(project.status).toBe(200);
    expect(json.data.project.inviteCode).toBeUndefined();
    expect(json.data.project.collaborators).toBeUndefined();
    expect(json.data.project.name).toBe("Alpha");
  });

  it("enforces scopes and records attribution on REST writes", async () => {
    const readOnly = await connect(alice, { resource: API, scopes: ["projects:read", "features:read"] });
    const denied = await createFeatureRoute(
      api(`/api/v1/projects/${alpha.id}/features`, readOnly.token, { method: "POST", body: JSON.stringify({ title: "X" }) }),
      { params: Promise.resolve({ projectSlug: alpha.id }) }
    );
    expect(denied.status).toBe(403);

    const writer = await connect(alice, { resource: API, label: "CLI (build box)" });
    const ok = await createFeatureRoute(
      api(`/api/v1/projects/${alpha.id}/features`, writer.token, {
        method: "POST",
        body: JSON.stringify({ title: "REST feature", actorName: "Spoofed Name" }),
      }),
      { params: Promise.resolve({ projectSlug: alpha.id }) }
    );
    expect(ok.status).toBe(201);
    const [log] = await db.select().from(schema.activityLogs).where(eq(schema.activityLogs.grantId, writer.grantId));
    expect(log.actorName).toBe("Alice via CLI (build box)");
  });
});

describe("Agents button data", () => {
  it("counts agents per project, shows the nudge once, and adds projects", async () => {
    await db.insert(schema.users).values({ id: "usr_carol", email: "carol@keyzor.test", name: "Carol", provider: "github" });
    const gamma = await createProject({ name: "Gamma", ownerId: "usr_carol" });
    const delta = await createProject({ name: "Delta", ownerId: "usr_carol" });

    let data = await getProjectAgents("usr_carol", gamma.id);
    expect(data.summary.count).toBe(0);
    expect(data.showNudge).toBe(true);

    await markAgentNudgeSeen("usr_carol");
    expect((await getProjectAgents("usr_carol", gamma.id)).showNudge).toBe(false);

    const { token, grantId } = await connect("usr_carol", { projectIds: [gamma.id], label: "Gemini CLI" });
    await callTool(token, "create_feature", { project: gamma.id, title: "Tracked" });

    data = await getProjectAgents("usr_carol", gamma.id);
    expect(data.summary.count).toBe(1);
    expect(data.agents[0].label).toBe("Gemini CLI");
    expect(data.agents[0].lastAction?.action).toBe("Created Feature Flowchart");
    expect(data.agents[0].stale).toBe(false);

    const onDelta = await getProjectAgents("usr_carol", delta.id);
    expect(onDelta.summary.count).toBe(0);
    expect(onDelta.otherAgents.map((a) => a.id)).toEqual([grantId]);

    await addProjectToAgent("usr_carol", grantId, delta.id);
    expect((await getProjectAgents("usr_carol", delta.id)).summary.count).toBe(1);
    await expect(addProjectToAgent(bob, grantId, delta.id)).rejects.toMatchObject({ status: 404 });
  });
});

describe("skill v3", () => {
  it("serves a public MCP skill with no secrets", async () => {
    const res = await helloRoute(new Request(`${BASE}/hello?format=skill`, { headers: { "User-Agent": "curl/8" } }));
    const md = await res.text();
    expect(md).toContain(`keyzor_skill_version: ${KEYZOR_SKILL_VERSION}`);
    expect(md).toContain(`claude mcp add --transport http keyzor ${MCP}`);
    expect(md).not.toMatch(/kz_live_|KEYZOR_API_KEY/);
  });

});

describe("phase 4: legacy kz_live_ keys are retired", () => {
  it("rejects a key that still exists in api_keys on the REST API", async () => {
    const key = await insertLegacyKey(alice);
    const res = await listProjectsRoute(new Request(`${BASE}/api/v1/projects`, { headers: { Authorization: `Bearer ${key}` } }));
    expect(res.status).toBe(401);
  });

  it("middleware answers REST calls with a retired key with reconnect instructions", async () => {
    const res = middleware(
      new NextRequest(`${BASE}/api/v1/projects`, { headers: { Authorization: "Bearer kz_live_abc123" } })
    );
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe("legacy_api_key_retired");
    expect(body.connect_command).toBe(`claude mcp add --transport http keyzor ${MCP}`);
    expect(body.cli_login_command).toBe(`npx @keyzor/cli login --url ${BASE}`);
    expect(body.fetch_command).toBe(`curl -s "${BASE}/hello?format=skill"`);
    expect(JSON.stringify(body)).not.toContain("abc123");

    // Session and agent-token calls pass straight through.
    const pass = middleware(new NextRequest(`${BASE}/api/v1/projects`, { headers: { Authorization: "Bearer kzat_x" } }));
    expect(pass.headers.get("x-middleware-next")).toBe("1");
    expect(middleware(new NextRequest(`${BASE}/api/v1/projects`)).headers.get("x-middleware-next")).toBe("1");
  });

  it("/hello explains the retirement for header keys and ?key=, and never echoes the key", async () => {
    const viaHeader = await helloRoute(
      new Request(`${BASE}/hello?format=skill`, { headers: { Authorization: "Bearer kz_live_secret1", "User-Agent": "curl/8" } })
    );
    expect(viaHeader.status).toBe(401);
    const text = await viaHeader.text();
    expect(text).toContain("retired");
    expect(text).toContain("npx @keyzor/cli login");
    expect(text).not.toContain("secret1");

    const viaQuery = await helloRoute(new Request(`${BASE}/hello?format=json&key=kz_live_secret2`));
    expect(viaQuery.status).toBe(401);
    const json = await viaQuery.json();
    expect(json.error).toBe("legacy_api_key_retired");
    expect(JSON.stringify(json)).not.toContain("secret2");

    // An agent token on /hello still just gets the public skill.
    const tokenRes = await helloRoute(
      new Request(`${BASE}/hello?format=skill`, { headers: { Authorization: "Bearer kzat_x", "User-Agent": "curl/8" } })
    );
    expect(tokenRes.status).toBe(200);
  });

  it("the key endpoints and key-based skill are gone", async () => {
    await expect(import("@/app/api/v1/keys/route" as string)).rejects.toThrow();
  });
});

/** A pre-Phase-4 key row, as it may still exist in production's api_keys table. */
async function insertLegacyKey(userId: string): Promise<string> {
  const raw = `kz_live_${crypto.randomBytes(18).toString("base64url")}`;
  await db.insert(schema.apiKeys).values({
    id: `key_${crypto.randomBytes(5).toString("hex")}`,
    userId,
    name: "legacy",
    keyHash: crypto.createHash("sha256").update(raw).digest("hex"),
    keyPrefix: raw.slice(0, 12),
  });
  return raw;
}
