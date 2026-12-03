import { resolveAgentTokenCaller } from "@/lib/api/auth-helper";
import { getPublicBaseUrl, TOKEN_PREFIX } from "@/lib/oauth/config";
import { handleMcpPayload } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
};

function unauthorized(req: Request, description: string) {
  const base = getPublicBaseUrl(req);
  // RFC 9728 §5.1: point the client at the protected-resource metadata to start OAuth.
  const challenge = `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", error="invalid_token", error_description="${description}"`;
  return Response.json(
    { jsonrpc: "2.0", id: null, error: { code: -32001, message: description } },
    { status: 401, headers: { ...CORS_HEADERS, "WWW-Authenticate": challenge, "Cache-Control": "no-store" } }
  );
}

export async function POST(req: Request) {
  const authHeader = req.headers.get("authorization") || "";
  const raw = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!raw) return unauthorized(req, "Sign in to KEYZOR to use this server.");
  if (!raw.startsWith(TOKEN_PREFIX.access)) {
    return unauthorized(req, "KEYZOR MCP needs an OAuth access token; API keys are not accepted here.");
  }
  const caller = await resolveAgentTokenCaller(req, raw, "mcp");
  if (!caller) return unauthorized(req, "The access token is invalid, expired, or was revoked.");

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = undefined;
  }

  const result = await handleMcpPayload(body, caller, getPublicBaseUrl(req));
  if (result === null) return new Response(null, { status: 202, headers: CORS_HEADERS });
  return Response.json(result, { headers: { ...CORS_HEADERS, "Cache-Control": "no-store" } });
}

// Stateless server: no server-initiated SSE stream and no sessions to delete.
export async function GET() {
  return new Response("Method Not Allowed", { status: 405, headers: { ...CORS_HEADERS, Allow: "POST" } });
}

export async function DELETE() {
  return new Response("Method Not Allowed", { status: 405, headers: { ...CORS_HEADERS, Allow: "POST" } });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
