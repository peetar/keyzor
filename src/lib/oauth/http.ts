import { NextResponse } from "next/server";
import { ALL_AGENT_SCOPES, DEVICE_CODE_GRANT_TYPE, getResourceAudiences } from "./config";
import { OAuthError } from "./errors";
import { RateLimitedError } from "./rate-limit";

/**
 * OAuth endpoints are called by agent programs (and possibly browser-based
 * clients) without cookies, so they allow any origin. No credentials are ever
 * read from cookies on these routes.
 */
export const OAUTH_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, MCP-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};

export function corsPreflight() {
  return new NextResponse(null, { status: 204, headers: OAUTH_CORS_HEADERS });
}

export function oauthJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { ...OAUTH_CORS_HEADERS, "Cache-Control": "no-store", Pragma: "no-cache" },
  });
}

export function oauthErrorResponse(err: unknown) {
  if (err instanceof RateLimitedError) {
    const res = oauthJson(err.toJSON(), 429);
    res.headers.set("Retry-After", String(err.retryAfterS));
    return res;
  }
  if (err instanceof OAuthError) return oauthJson(err.toJSON(), err.status);
  console.error("[oauth] unexpected error", err instanceof Error ? err.message : err);
  return oauthJson({ error: "server_error", error_description: "Unexpected server error." }, 500);
}

/** Token/revoke bodies are form-encoded per RFC 6749; JSON is accepted too. */
export async function readOAuthBody(req: Request): Promise<Record<string, string>> {
  const type = req.headers.get("content-type") || "";
  try {
    if (type.includes("application/json")) {
      const json = (await req.json()) as Record<string, unknown>;
      return Object.fromEntries(
        Object.entries(json).filter(([, v]) => typeof v === "string") as Array<[string, string]>
      );
    }
    const text = await req.text();
    return Object.fromEntries(new URLSearchParams(text));
  } catch {
    throw new OAuthError("invalid_request", "Request body could not be parsed.");
  }
}

export function buildAuthorizationServerMetadata(baseUrl: string) {
  return {
    issuer: baseUrl,
    authorization_endpoint: `${baseUrl}/oauth/authorize`,
    token_endpoint: `${baseUrl}/oauth/token`,
    registration_endpoint: `${baseUrl}/oauth/register`,
    revocation_endpoint: `${baseUrl}/oauth/revoke`,
    device_authorization_endpoint: `${baseUrl}/oauth/device_authorization`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token", DEVICE_CODE_GRANT_TYPE],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ALL_AGENT_SCOPES,
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${baseUrl}/hello`,
  };
}

export function buildProtectedResourceMetadata(baseUrl: string, which: "mcp" | "api") {
  return {
    resource: getResourceAudiences(baseUrl)[which],
    authorization_servers: [baseUrl],
    scopes_supported: ALL_AGENT_SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: which === "mcp" ? "KEYZOR MCP server" : "KEYZOR REST API",
    resource_documentation: `${baseUrl}/hello`,
  };
}
