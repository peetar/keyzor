/**
 * Minimal stateless MCP server over Streamable HTTP (JSON responses, no SSE,
 * no sessions). Every POST is authenticated with an OAuth access token bound
 * to the /mcp resource. Spec: docs/plans/KEYZOR_AGENT_AUTH_V2_SPEC.md §8.3.
 */
import { KEYZOR_BEHAVIOR_RULES_MD, KEYZOR_KPP_RULES_MD } from "@/lib/api/instructional-envelope";
import { KEYZOR_SKILL_VERSION } from "@/lib/api/skill-version";
import type { ResolvedCaller } from "@/lib/api/auth-helper";
import { grantCoversProject } from "@/lib/api/project-access";
import { callTool, listToolsForCaller, ToolError } from "@/lib/mcp/tools";
import { getKpps } from "@/lib/services/item-service";

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: string | number | null; result: unknown }
  | { jsonrpc: "2.0"; id: string | number | null; error: { code: number; message: string; data?: unknown } };

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

export function buildServerInstructions(): string {
  return [
    "KEYZOR keeps the user's personal projects (KPPs: to-dos, reminders, and goals), and tracks feature flowcharts for their software projects. You act as the signed-in user, limited to the projects and permissions they approved.",
    "",
    KEYZOR_KPP_RULES_MD,
    "# Software projects",
    "",
    "Before updating a feature, call list_projects and pick the software project that matches the current repository (folder name, package.json name, or git remote). If none matches or it's ambiguous, ask the user.",
    "",
    KEYZOR_BEHAVIOR_RULES_MD,
  ].join("\n");
}

/** Tells the agent up front which KPPs exist and what each is for. */
async function describeCallerKpps(caller: ResolvedCaller): Promise<string> {
  const kpps = (await getKpps(caller.userId)).filter((k) => grantCoversProject(caller, k.id));
  if (kpps.length === 0) return "";
  const lines = kpps.slice(0, 20).map((k) => {
    // Only the user's own words go into instructions. A shared KPP's description is someone else's text.
    const purpose = k.isOwner ? k.purpose.replace(/\s+/g, " ").trim().slice(0, 160) : "shared with the user";
    return `- \`${k.ref}\`${purpose ? `: ${purpose}` : ""}`;
  });
  return `\n\n## This user's KPPs\n\n${lines.join("\n")}\n`;
}

const PROMPTS = [
  {
    name: "keyzor_workflow",
    title: "KEYZOR workflow rules",
    description: "How to use KPPs (personal projects), the 4 Core Questions, and when to offer flowchart updates.",
  },
];

function ok(id: JsonRpcRequest["id"], result: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

function err(id: JsonRpcRequest["id"], code: number, message: string): JsonRpcResponse {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function toolResult(payload: unknown, isError = false) {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
  return {
    content: [{ type: "text", text }],
    ...(isError ? { isError: true } : { structuredContent: payload as Record<string, unknown> }),
  };
}

async function handleMessage(
  msg: JsonRpcRequest,
  caller: ResolvedCaller,
  baseUrl: string
): Promise<JsonRpcResponse | null> {
  const isNotification = msg.id === undefined;
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return isNotification ? null : err(msg.id, INVALID_REQUEST, "Invalid JSON-RPC request.");
  }
  if (msg.method.startsWith("notifications/")) return null;

  const params = msg.params ?? {};
  switch (msg.method) {
    case "initialize": {
      const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return ok(msg.id, {
        protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
        serverInfo: { name: "keyzor", title: "KEYZOR", version: `skill-${KEYZOR_SKILL_VERSION}` },
        instructions: buildServerInstructions() + (await describeCallerKpps(caller)),
      });
    }
    case "ping":
      return ok(msg.id, {});
    case "tools/list":
      return ok(msg.id, { tools: listToolsForCaller(caller) });
    case "tools/call": {
      const name = params.name;
      if (typeof name !== "string") return err(msg.id, INVALID_PARAMS, "'name' is required.");
      const args = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Record<
        string,
        unknown
      >;
      try {
        return ok(msg.id, toolResult(await callTool(name, args, { caller, baseUrl })));
      } catch (e) {
        if (e instanceof ToolError) return ok(msg.id, toolResult(e.message, true));
        // Service-layer validation errors are plain Errors with user-facing messages.
        return ok(msg.id, toolResult((e as Error).message || "Tool failed.", true));
      }
    }
    case "prompts/list":
      return ok(msg.id, { prompts: PROMPTS });
    case "prompts/get": {
      if (params.name !== "keyzor_workflow") return err(msg.id, INVALID_PARAMS, "Unknown prompt.");
      return ok(msg.id, {
        description: PROMPTS[0].description,
        messages: [{ role: "user", content: { type: "text", text: buildServerInstructions() } }],
      });
    }
    case "resources/list":
      return ok(msg.id, { resources: [] });
    default:
      return isNotification ? null : err(msg.id, METHOD_NOT_FOUND, `Method '${msg.method}' not found.`);
  }
}

/**
 * Processes a POST body. Returns the JSON body to send, or null when every
 * message was a notification/response (caller answers 202 Accepted).
 */
export async function handleMcpPayload(
  body: unknown,
  caller: ResolvedCaller,
  baseUrl: string
): Promise<unknown | null> {
  if (body === undefined) return err(null, PARSE_ERROR, "Parse error.");
  const batch = Array.isArray(body);
  const messages = (batch ? body : [body]) as JsonRpcRequest[];
  if (messages.length === 0) return err(null, INVALID_REQUEST, "Empty batch.");

  const responses: JsonRpcResponse[] = [];
  for (const m of messages) {
    if (!m || typeof m !== "object") {
      responses.push(err(null, INVALID_REQUEST, "Invalid JSON-RPC message."));
      continue;
    }
    // Client responses to server requests: we never send any, so ignore.
    if (!("method" in m)) continue;
    try {
      const r = await handleMessage(m, caller, baseUrl);
      if (r) responses.push(r);
    } catch (e) {
      responses.push(err(m.id, INTERNAL_ERROR, (e as Error).message || "Internal error."));
    }
  }
  if (responses.length === 0) return null;
  return batch ? responses : responses[0];
}
