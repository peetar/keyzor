/**
 * Agent auth v2, Phase 3: device authorization grant, /device approval,
 * logout ending the connection, rate limits, and the keyzor CLI end to end
 * against the real route handlers. In-memory PGlite (see vitest.config.ts).
 */
import fs from "fs";
import os from "os";
import path from "path";
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, ensureDatabaseReady } from "@/db";
import * as schema from "@/db/schema";
import { createProject } from "@/lib/services/lifecycle-service";
import { DEVICE_CODE_GRANT_TYPE, FIRST_PARTY_CLI_CLIENT_ID } from "@/lib/oauth/config";
import {
  approveDeviceRequest,
  createDeviceAuthorization,
  denyDeviceRequest,
  lookupDeviceRequest,
  normalizeUserCode,
  pollDeviceToken,
} from "@/lib/oauth/device";
import { hitRateLimit } from "@/lib/oauth/rate-limit";
import { POST as deviceAuthorizationRoute } from "@/app/oauth/device_authorization/route";
import { POST as tokenRoute } from "@/app/oauth/token/route";
import { POST as revokeRoute } from "@/app/oauth/revoke/route";
import { POST as registerRoute } from "@/app/oauth/register/route";
import { GET as asMetadataRoute } from "@/app/.well-known/oauth-authorization-server/route";
import { POST as mcpRoute } from "@/app/mcp/route";
import { GET as helloRoute } from "@/app/hello/route";

const BASE = "https://keyzor.test";
const CHOICES = {
  scopes: ["projects:read", "features:read", "features:write"],
  allProjects: false,
  label: "",
};

let alice: string;
let alpha: { id: string; slug: string };

function form(path: string, params: Record<string, string>, ip = "203.0.113.1") {
  return new Request(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "x-forwarded-for": ip },
    body: new URLSearchParams(params).toString(),
  });
}

async function startDevice(deviceName = "build-box") {
  return createDeviceAuthorization({
    clientId: FIRST_PARTY_CLI_CLIENT_ID,
    deviceName,
    location: "Austin, US",
    baseUrl: BASE,
  });
}

async function whoami(token: string) {
  const res = await mcpRoute(
    new Request(`${BASE}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "whoami", arguments: {} } }),
    })
  );
  return { status: res.status, body: res.status === 200 ? await res.json() : null };
}

beforeAll(async () => {
  await ensureDatabaseReady();
  await db.insert(schema.users).values({ id: "usr_alice", email: "alice@keyzor.test", name: "Alice", provider: "github" });
  alice = "usr_alice";
  const a = await createProject({ name: "Alpha", ownerId: alice });
  alpha = { id: a.id, slug: a.slug };
});

describe("device authorization endpoint", () => {
  it("is advertised in authorization server metadata", async () => {
    const meta = await (await asMetadataRoute(new Request(`${BASE}/.well-known/oauth-authorization-server`))).json();
    expect(meta.device_authorization_endpoint).toBe(`${BASE}/oauth/device_authorization`);
    expect(meta.grant_types_supported).toContain(DEVICE_CODE_GRANT_TYPE);
  });

  it("issues a device code and a readable user code to the keyzor CLI", async () => {
    const res = await deviceAuthorizationRoute(form("/oauth/device_authorization", { client_id: "keyzor-cli", device_name: "laptop" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.device_code).toMatch(/^kzdc_/);
    expect(body.user_code).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
    expect(body.verification_uri).toBe(`${BASE}/device`);
    expect(body.verification_uri_complete).toBe(`${BASE}/device?user_code=${body.user_code}`);
    expect(body.expires_in).toBe(600);
    expect(body.interval).toBe(5);
    // Only hashes are stored.
    const rows = await db.select().from(schema.oauthPendingAuthorizations).where(eq(schema.oauthPendingAuthorizations.kind, "device"));
    expect(rows.some((r) => r.userCode === body.user_code || r.codeHash === body.device_code)).toBe(false);
  });

  it("refuses other clients (only first-party apps may show a device prompt)", async () => {
    const res = await deviceAuthorizationRoute(form("/oauth/device_authorization", { client_id: "kzc_someone" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("unauthorized_client");
  });
});

describe("user codes", () => {
  it("accepts lowercase and missing dashes, rejects lookalikes", async () => {
    expect(normalizeUserCode("bcdf-ghjk")).toBe("BCDFGHJK");
    expect(normalizeUserCode(" bcdf ghjk ")).toBe("BCDFGHJK");
    expect(normalizeUserCode("BCDF-GHJ0")).toBeNull();
    expect(normalizeUserCode("ABCD-EFGH")).toBeNull(); // vowels aren't in the alphabet
    const start = await startDevice();
    const lookup = await lookupDeviceRequest(start.user_code.toLowerCase().replace("-", ""));
    expect(lookup.ok).toBe(true);
    if (lookup.ok) {
      expect(lookup.pending.deviceName).toBe("build-box");
      expect(lookup.pending.requestLocation).toBe("Austin, US");
    }
    expect((await lookupDeviceRequest("BCDF-GHJK")).ok).toBe(false);
  });
});

describe("polling", () => {
  it("returns authorization_pending, then slow_down when polling too fast", async () => {
    const start = await startDevice();
    const t0 = Date.now();
    await expect(pollDeviceToken({ deviceCode: start.device_code, clientId: FIRST_PARTY_CLI_CLIENT_ID, location: null, now: t0 }))
      .rejects.toMatchObject({ code: "authorization_pending" });
    await expect(pollDeviceToken({ deviceCode: start.device_code, clientId: FIRST_PARTY_CLI_CLIENT_ID, location: null, now: t0 + 1000 }))
      .rejects.toMatchObject({ code: "slow_down" });
    // Interval is now 10s: 6s later is still too fast, 11s later is fine.
    await expect(pollDeviceToken({ deviceCode: start.device_code, clientId: FIRST_PARTY_CLI_CLIENT_ID, location: null, now: t0 + 7000 }))
      .rejects.toMatchObject({ code: "slow_down" });
    await expect(pollDeviceToken({ deviceCode: start.device_code, clientId: FIRST_PARTY_CLI_CLIENT_ID, location: null, now: t0 + 30000 }))
      .rejects.toMatchObject({ code: "authorization_pending" });
  });

  it("issues tokens once after approval, scoped to the chosen projects", async () => {
    const start = await startDevice("build-box");
    await approveDeviceRequest({ userId: alice, userCode: start.user_code, choices: { ...CHOICES, projectIds: [alpha.id] } });

    const res = await tokenRoute(form("/oauth/token", { grant_type: DEVICE_CODE_GRANT_TYPE, device_code: start.device_code, client_id: "keyzor-cli" }));
    expect(res.status).toBe(200);
    const tokens = await res.json();
    expect(tokens.access_token).toMatch(/^kzat_/);
    expect(tokens.refresh_token).toMatch(/^kzrt_/);

    const me = await whoami(tokens.access_token);
    expect(me.status).toBe(200);
    expect(me.body.result.structuredContent).toMatchObject({
      user: "Alice via keyzor CLI (build-box)",
      connection: "keyzor CLI (build-box)",
      projects: [alpha.id],
    });

    // The code is single-use.
    const again = await tokenRoute(form("/oauth/token", { grant_type: DEVICE_CODE_GRANT_TYPE, device_code: start.device_code, client_id: "keyzor-cli" }));
    expect((await again.json()).error).toBe("invalid_grant");
    // And it can't be approved twice.
    expect((await lookupDeviceRequest(start.user_code)).ok).toBe(false);
  });

  it("reports access_denied when the user cancels", async () => {
    const start = await startDevice();
    await denyDeviceRequest(alice, start.user_code);
    await expect(pollDeviceToken({ deviceCode: start.device_code, clientId: FIRST_PARTY_CLI_CLIENT_ID, location: null }))
      .rejects.toMatchObject({ code: "access_denied" });
  });

  it("reports expired_token after ten minutes", async () => {
    const start = await startDevice();
    await expect(
      pollDeviceToken({ deviceCode: start.device_code, clientId: FIRST_PARTY_CLI_CLIENT_ID, location: null, now: Date.now() + 11 * 60 * 1000 })
    ).rejects.toMatchObject({ code: "expired_token" });
    await expect(pollDeviceToken({ deviceCode: "kzdc_nope", clientId: FIRST_PARTY_CLI_CLIENT_ID, location: null }))
      .rejects.toMatchObject({ code: "invalid_grant" });
  });

  it("requires at least one project and permission", async () => {
    const start = await startDevice();
    await expect(approveDeviceRequest({ userId: alice, userCode: start.user_code, choices: { ...CHOICES, projectIds: [] } }))
      .rejects.toMatchObject({ code: "invalid_request" });
    // The code is still usable after a validation error.
    expect((await lookupDeviceRequest(start.user_code)).ok).toBe(true);
  });
});

describe("connections per device and logout", () => {
  it("gives each device its own connection, and logout ends only that one", async () => {
    const issue = async (name: string) => {
      const start = await startDevice(name);
      await approveDeviceRequest({ userId: alice, userCode: start.user_code, choices: { ...CHOICES, projectIds: [alpha.id] } });
      return pollDeviceToken({ deviceCode: start.device_code, clientId: FIRST_PARTY_CLI_CLIENT_ID, location: null });
    };
    const laptop = await issue("laptop-x");
    const server = await issue("server-x");

    const grants = await db.select().from(schema.agentGrants).where(eq(schema.agentGrants.clientId, FIRST_PARTY_CLI_CLIENT_ID));
    const labels = grants.filter((g) => !g.revokedAt).map((g) => g.label);
    expect(labels).toContain("keyzor CLI (laptop-x)");
    expect(labels).toContain("keyzor CLI (server-x)");

    const res = await revokeRoute(form("/oauth/revoke", { token: laptop.refresh_token, client_id: "keyzor-cli" }));
    expect(res.status).toBe(200);
    expect((await whoami(laptop.access_token)).status).toBe(401);
    expect((await whoami(server.access_token)).status).toBe(200);

    const [laptopGrant] = (await db.select().from(schema.agentGrants)).filter((g) => g.label === "keyzor CLI (laptop-x)");
    expect(laptopGrant.revokedAt).not.toBeNull();
  });
});

describe("rate limits", () => {
  it("counts hits per subject and window", async () => {
    const rule = { name: "test_rule", limit: 3, windowMs: 60_000 };
    const now = 1_800_000_000_000;
    for (let i = 0; i < 3; i++) expect((await hitRateLimit(rule, "1.2.3.4", now)).ok).toBe(true);
    const blocked = await hitRateLimit(rule, "1.2.3.4", now);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterS).toBeGreaterThan(0);
    expect((await hitRateLimit(rule, "5.6.7.8", now)).ok).toBe(true);
    expect((await hitRateLimit(rule, "1.2.3.4", now + 60_000)).ok).toBe(true);
  });

  it("returns 429 with Retry-After from client registration", async () => {
    const register = () =>
      registerRoute(
        new Request(`${BASE}/oauth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.77" },
          body: JSON.stringify({ client_name: "spam", redirect_uris: ["http://127.0.0.1:9/cb"] }),
        })
      );
    for (let i = 0; i < 20; i++) expect((await register()).status).toBe(201);
    const res = await register();
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await res.json()).error).toBe("too_many_requests");
  });
});

describe("skill for agents without MCP", () => {
  it("is public, secret-free, and points at the CLI", async () => {
    const res = await helloRoute(new Request(`${BASE}/hello?format=skill&via=cli`));
    expect(res.status).toBe(200);
    const md = await res.text();
    expect(md).toContain("npx @keyzor/cli login --url https://keyzor.test");
    expect(md).toContain("Never read, print, copy, or edit the CLI's credentials file");
    expect(md).toContain("Would you like me to update the KEYZOR flowchart?");
    expect(md).not.toMatch(/kz_live_|kzat_|kzrt_/);
    const mcp = await (await helloRoute(new Request(`${BASE}/hello?format=skill`))).text();
    expect(mcp).toContain("via=cli");
  });
});

describe("keyzor CLI end to end", () => {
  it("logs in with the device flow, calls tools, and logs out", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "keyzor-cli-e2e-"));
    process.env.KEYZOR_CONFIG_DIR = dir;
    const { deviceLogin } = await import("../cli/src/oauth.js");
    const { callTool } = await import("../cli/src/mcp.js");
    const { logout } = await import("../cli/src/oauth.js");
    const { loadCredentials } = await import("../cli/src/credentials.js");

    const routes: Record<string, (req: Request) => Promise<Response>> = {
      "/oauth/device_authorization": deviceAuthorizationRoute,
      "/oauth/token": tokenRoute,
      "/oauth/revoke": revokeRoute,
      "/mcp": mcpRoute,
    };
    // Routes the CLI's HTTP calls straight into the Next.js route handlers.
    const fetchImpl = (async (url: string, init: RequestInit) => {
      const handler = routes[new URL(url).pathname];
      if (!handler) return new Response("not found", { status: 404 });
      return handler(new Request(url, { ...init, headers: { ...(init.headers as Record<string, string>), "x-forwarded-for": "192.0.2.10" } }));
    }) as unknown as typeof fetch;

    let shownCode = "";
    await deviceLogin({
      baseUrl: BASE,
      deviceName: "ci-runner",
      browser: false,
      fetchImpl,
      log: (m: string) => {
        const match = m.match(/[A-Z]{4}-[A-Z]{4}/);
        if (match) shownCode = match[0];
        return true;
      },
      // The "user" approves in the browser while the CLI waits.
      sleepImpl: async () => {
        if (shownCode && (await lookupDeviceRequest(shownCode)).ok) {
          await approveDeviceRequest({ userId: alice, userCode: shownCode, choices: { ...CHOICES, projectIds: [alpha.id] } });
        }
      },
    });
    expect(shownCode).not.toBe("");
    expect(loadCredentials(BASE)?.access_token).toMatch(/^kzat_/);
    expect(fs.readFileSync(path.join(dir, "credentials.json"), "utf8")).toContain("kzrt_");

    const me = await callTool(BASE, "whoami", {}, { fetchImpl });
    expect(me.user).toBe("Alice via keyzor CLI (ci-runner)");

    const created = await callTool(BASE, "create_feature", { project: alpha.slug, title: "Device flow" }, { fetchImpl });
    expect(created.feature.title).toBe("Device flow");

    const [log] = await db
      .select()
      .from(schema.activityLogs)
      .where(eq(schema.activityLogs.actorName, "Alice via keyzor CLI (ci-runner)"));
    expect(log?.grantId).toBeTruthy();

    // Not allowed to create projects (scope not granted).
    await expect(callTool(BASE, "create_project", { name: "Nope" }, { fetchImpl })).rejects.toThrow();

    expect(await logout(BASE, { fetchImpl })).toEqual({ logged_out: true });
    expect(loadCredentials(BASE)).toBeNull();
    const [grant] = await db.select().from(schema.agentGrants).where(eq(schema.agentGrants.id, log!.grantId!));
    expect(grant.revokedAt).not.toBeNull();
  });
});
