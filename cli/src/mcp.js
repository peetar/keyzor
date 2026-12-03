// Minimal client for the KEYZOR MCP server (stateless Streamable HTTP, JSON responses).
import { CliError, getAccessToken } from "./oauth.js";

const PROTOCOL_VERSION = "2025-06-18";
let nextId = 1;

async function post(baseUrl, token, payload, fetchImpl) {
  let res;
  try {
    res = await fetchImpl(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": PROTOCOL_VERSION,
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    throw new CliError(`Could not reach ${baseUrl}: ${err.message}`, "network_error");
  }
  return res;
}

/** Sends one JSON-RPC request, refreshing the access token once on 401. */
export async function mcpRequest(baseUrl, method, params, { fetchImpl = fetch } = {}) {
  const payload = { jsonrpc: "2.0", id: nextId++, method, params };
  let token = await getAccessToken(baseUrl, { fetchImpl });
  let res = await post(baseUrl, token, payload, fetchImpl);
  if (res.status === 401) {
    token = await getAccessToken(baseUrl, { force: true, fetchImpl });
    res = await post(baseUrl, token, payload, fetchImpl);
  }
  if (res.status === 401) {
    throw new CliError("KEYZOR rejected this device's credentials. Run `npx @keyzor/cli login` again.", "not_logged_in");
  }
  let body;
  try {
    body = await res.json();
  } catch {
    throw new CliError(`Unexpected response from ${baseUrl}/mcp (HTTP ${res.status}).`, "bad_response");
  }
  if (body.error) throw new CliError(body.error.message || "MCP request failed.", "mcp_error");
  return body.result;
}

/** Calls a tool and returns its structured result; tool errors become CliErrors. */
export async function callTool(baseUrl, name, args = {}, opts = {}) {
  const result = await mcpRequest(baseUrl, "tools/call", { name, arguments: args }, opts);
  const text = (result?.content || [])
    .filter((c) => c.type === "text")
    .map((c) => c.text)
    .join("\n");
  if (result?.isError) throw new CliError(text || `Tool ${name} failed.`, "tool_error");
  if (result?.structuredContent !== undefined) return result.structuredContent;
  try {
    return JSON.parse(text);
  } catch {
    return { result: text };
  }
}

export async function listTools(baseUrl, opts = {}) {
  const result = await mcpRequest(baseUrl, "tools/list", {}, opts);
  return result?.tools || [];
}
