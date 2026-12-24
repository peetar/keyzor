import { registerDynamicClient } from "@/lib/oauth/clients";
import { OAuthError } from "@/lib/oauth/errors";
import { corsPreflight, oauthErrorResponse, oauthJson } from "@/lib/oauth/http";
import { RATE_LIMITS, enforceRateLimit, getClientIp } from "@/lib/oauth/rate-limit";

export const dynamic = "force-dynamic";

/**
 * RFC 7591 Dynamic Client Registration. Public clients only; redirect URIs must
 * be loopback or allowlisted (spec §4.3). Rate-limited per IP.
 */
export async function POST(req: Request) {
  try {
    await enforceRateLimit(RATE_LIMITS.register, getClientIp(req.headers));
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      throw new OAuthError("invalid_client_metadata", "Request body must be JSON.");
    }
    const client = await registerDynamicClient(body);
    return oauthJson(
      {
        client_id: client.id,
        client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
        client_name: client.clientName,
        redirect_uris: client.redirectUris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      },
      201
    );
  } catch (err) {
    return oauthErrorResponse(err);
  }
}

export const OPTIONS = corsPreflight;
