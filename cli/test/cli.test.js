// Unit tests for the keyzor CLI. Zero dependencies: run with `node --test cli/test/cli.test.js`.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "keyzor-cli-test-"));
process.env.KEYZOR_CONFIG_DIR = tmp;

const { parseArgs, planCommand, resolveBaseUrl, featureFieldArgs, main } = await import("../src/cli.js");
const creds = await import("../src/credentials.js");
const { deviceLogin, getAccessToken, logout, CLIENT_ID } = await import("../src/oauth.js");
const { callTool } = await import("../src/mcp.js");

const BASE = "https://keyzor.example";

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** A fake server: routes by path, records requests. */
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const u = new URL(url);
    const body = init.body ?? "";
    calls.push({ path: u.pathname, body, headers: init.headers || {} });
    const handler = routes[u.pathname];
    if (!handler) return jsonResponse(404, { error: "not_found" });
    return handler(body, init, calls);
  };
  fn.calls = calls;
  return fn;
}

test("parseArgs handles positionals, --flag value, --flag=value and booleans", () => {
  const p = parseArgs(["feature", "create", "--project", "app", "--title=Dark mode", "--pretty"]);
  assert.deepEqual(p.positionals, ["feature", "create"]);
  assert.deepEqual(p.flags, { project: "app", title: "Dark mode", pretty: true });
  assert.throws(() => parseArgs(["feature", "list", "--project"]), /needs a value/);
});

test("planCommand maps commands to MCP tools", () => {
  const plan = (argv) => planCommand(parseArgs(argv));
  assert.deepEqual(plan(["whoami"]), { tool: "whoami", args: {} });
  assert.deepEqual(plan(["project", "list"]), { tool: "list_projects", args: {} });
  assert.deepEqual(plan(["feature", "list", "--project", "app"]), { tool: "list_features", args: { project: "app" } });
  assert.deepEqual(plan(["feature", "advance", "feat_1", "--notes", "done"]), {
    tool: "update_feature",
    args: { feature: "feat_1", action: "advance", notes: "done" },
  });
  assert.deepEqual(plan(["feature", "update", "feat_1", "--stage", "Build", "--owner", "Ana"]), {
    tool: "update_feature",
    args: { feature: "feat_1", stageName: "Build", currentOwner: "Ana", action: "set_stage" },
  });
  assert.deepEqual(plan(["link", "attach", "feat_1", "--label", "PR", "--url", "https://x.test/pr/1", "--type", "pr"]), {
    tool: "attach_link",
    args: { feature: "feat_1", label: "PR", url: "https://x.test/pr/1", linkType: "pr" },
  });
  assert.deepEqual(plan(["call", "get_doc", "--json", '{"doc_id":"d1"}']), { tool: "get_doc", args: { doc_id: "d1" } });
  assert.throws(() => plan(["feature", "create", "--project", "app"]), /--title/);
  assert.throws(() => plan(["nope"]), /Unknown command/);
});

test("doc attach reads the file and sends its basename", () => {
  const file = path.join(tmp, "design.md");
  fs.writeFileSync(file, "# Design\n");
  const plan = planCommand(parseArgs(["doc", "attach", file, "--feature", "feat_1"]));
  assert.deepEqual(plan, {
    tool: "upload_doc",
    args: { feature: "feat_1", filename: "design.md", content: "# Design\n" },
  });
});

test("featureFieldArgs renames flags to tool fields", () => {
  assert.deepEqual(featureFieldArgs({ "target-date": "2027-01-01", priority: "high", junk: "x" }), {
    targetDate: "2027-01-01",
    priority: "high",
  });
});

test("resolveBaseUrl requires https except for localhost", () => {
  assert.equal(resolveBaseUrl({}, {}, null), "https://keyzor.vercel.app");
  assert.equal(resolveBaseUrl({}, {}, "http://localhost:3123"), "http://localhost:3123");
  assert.equal(resolveBaseUrl({ url: "https://k.test/some/path" }, {}, "http://localhost:3123"), "https://k.test");
  assert.equal(resolveBaseUrl({}, { KEYZOR_URL: "http://localhost:3123" }, null), "http://localhost:3123");
  assert.throws(() => resolveBaseUrl({ url: "http://evil.test" }, {}, null), /https/);
});

test("credential paths follow platform conventions", () => {
  assert.equal(
    creds.getConfigDir({ APPDATA: "C:\\Users\\a\\AppData\\Roaming" }, "win32"),
    path.join("C:\\Users\\a\\AppData\\Roaming", "keyzor")
  );
  assert.equal(creds.getConfigDir({ XDG_CONFIG_HOME: "/x" }, "linux"), path.join("/x", "keyzor"));
  assert.equal(creds.getConfigDir({ KEYZOR_CONFIG_DIR: "/override" }, "darwin"), "/override");
});

test("credentials are stored per server and private to the user", () => {
  creds.saveCredentials(BASE, { access_token: "a", refresh_token: "r", expires_at: 1 });
  creds.saveCredentials("https://other.example", { access_token: "b", refresh_token: "s", expires_at: 1 });
  assert.equal(creds.loadCredentials(BASE).access_token, "a");
  assert.equal(creds.loadCredentials("https://other.example").access_token, "b");
  if (process.platform !== "win32") {
    const mode = fs.statSync(creds.getCredentialsPath()).mode & 0o777;
    assert.equal(mode, 0o600);
  }
  assert.equal(creds.clearCredentials(BASE), true);
  assert.equal(creds.loadCredentials(BASE), null);
  creds.clearCredentials("https://other.example");
});

test("deviceLogin polls through pending and slow_down, then stores tokens", async () => {
  let polls = 0;
  const fetchImpl = fakeFetch({
    "/oauth/device_authorization": (body) => {
      const p = new URLSearchParams(body);
      assert.equal(p.get("client_id"), CLIENT_ID);
      assert.equal(p.get("device_name"), "test-box");
      return jsonResponse(200, {
        device_code: "kzdc_x",
        user_code: "BCDF-GHJK",
        verification_uri: `${BASE}/device`,
        verification_uri_complete: `${BASE}/device?user_code=BCDF-GHJK`,
        expires_in: 600,
        interval: 5,
      });
    },
    "/oauth/token": (body) => {
      const p = new URLSearchParams(body);
      assert.equal(p.get("grant_type"), "urn:ietf:params:oauth:grant-type:device_code");
      polls++;
      if (polls === 1) return jsonResponse(400, { error: "authorization_pending" });
      if (polls === 2) return jsonResponse(400, { error: "slow_down" });
      return jsonResponse(200, { access_token: "kzat_1", refresh_token: "kzrt_1", expires_in: 3600, scope: "projects:read" });
    },
  });
  const sleeps = [];
  const logs = [];
  await deviceLogin({
    baseUrl: BASE,
    deviceName: "test-box",
    browser: false,
    log: (m) => logs.push(m),
    fetchImpl,
    sleepImpl: async (ms) => sleeps.push(ms),
  });
  assert.deepEqual(sleeps, [5000, 5000, 10000]);
  assert.ok(logs.join("\n").includes("BCDF-GHJK"));
  assert.equal(creds.loadCredentials(BASE).access_token, "kzat_1");
  assert.equal(creds.getDefaultServer(), BASE);
});

test("deviceLogin reports a declined request", async () => {
  const fetchImpl = fakeFetch({
    "/oauth/device_authorization": () =>
      jsonResponse(200, { device_code: "d", user_code: "BCDF-GHJK", verification_uri: "v", expires_in: 600, interval: 1 }),
    "/oauth/token": () => jsonResponse(400, { error: "access_denied" }),
  });
  await assert.rejects(
    deviceLogin({ baseUrl: "https://declined.example", browser: false, log: () => {}, fetchImpl, sleepImpl: async () => {} }),
    /declined/
  );
});

test("getAccessToken refreshes near expiry and clears revoked credentials", async () => {
  creds.saveCredentials(BASE, { access_token: "old", refresh_token: "kzrt_old", expires_at: Date.now() + 10_000 });
  const ok = fakeFetch({
    "/oauth/token": (body) => {
      assert.equal(new URLSearchParams(body).get("refresh_token"), "kzrt_old");
      return jsonResponse(200, { access_token: "new", refresh_token: "kzrt_new", expires_in: 3600 });
    },
  });
  assert.equal(await getAccessToken(BASE, { fetchImpl: ok }), "new");
  assert.equal(creds.loadCredentials(BASE).refresh_token, "kzrt_new");
  // Still fresh: no network call.
  assert.equal(await getAccessToken(BASE, { fetchImpl: ok }), "new");
  assert.equal(ok.calls.length, 1);

  const revoked = fakeFetch({ "/oauth/token": () => jsonResponse(400, { error: "invalid_grant" }) });
  await assert.rejects(getAccessToken(BASE, { force: true, fetchImpl: revoked }), /login/);
  assert.equal(creds.loadCredentials(BASE), null);
});

test("callTool sends the bearer token, retries once on 401, and surfaces tool errors", async () => {
  creds.saveCredentials(BASE, { access_token: "stale", refresh_token: "kzrt_1", expires_at: Date.now() + 3_600_000 });
  let mcpCalls = 0;
  const fetchImpl = fakeFetch({
    "/oauth/token": () => jsonResponse(200, { access_token: "fresh", refresh_token: "kzrt_2", expires_in: 3600 }),
    "/mcp": (body, init) => {
      mcpCalls++;
      if (init.headers.Authorization === "Bearer stale") return jsonResponse(401, {});
      const req = JSON.parse(body);
      assert.equal(req.method, "tools/call");
      if (req.params.name === "broken") {
        return jsonResponse(200, { jsonrpc: "2.0", id: req.id, result: { isError: true, content: [{ type: "text", text: "No access" }] } });
      }
      return jsonResponse(200, {
        jsonrpc: "2.0",
        id: req.id,
        result: { content: [{ type: "text", text: "{}" }], structuredContent: { user: "Ana" } },
      });
    },
  });
  assert.deepEqual(await callTool(BASE, "whoami", {}, { fetchImpl }), { user: "Ana" });
  assert.equal(mcpCalls, 2);
  await assert.rejects(callTool(BASE, "broken", {}, { fetchImpl }), /No access/);
});

test("logout revokes the refresh token and forgets it", async () => {
  creds.saveCredentials(BASE, { access_token: "a", refresh_token: "kzrt_bye", expires_at: Date.now() + 3_600_000 });
  const fetchImpl = fakeFetch({ "/oauth/revoke": () => new Response(null, { status: 200 }) });
  assert.deepEqual(await logout(BASE, { fetchImpl }), { logged_out: true });
  assert.equal(new URLSearchParams(fetchImpl.calls[0].body).get("token"), "kzrt_bye");
  assert.equal(creds.loadCredentials(BASE), null);
});

test("main prints JSON errors and usage exit codes", async () => {
  const out = [];
  const err = [];
  const io = { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) } };
  assert.equal(await main(["bogus"], io), 2);
  assert.equal(JSON.parse(out[0]).error, "usage");
  out.length = 0;
  assert.equal(await main(["whoami", "--url", "https://nobody.example"], io), 1);
  assert.equal(JSON.parse(out[0]).error, "not_logged_in");
});
