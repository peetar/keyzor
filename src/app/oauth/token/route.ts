import { OAuthError } from "@/lib/oauth/errors";
import { corsPreflight, oauthErrorResponse, oauthJson, readOAuthBody } from "@/lib/oauth/http";
import {
  cleanupExpiredOAuthRows,
  exchangeAuthorizationCode,
  getCoarseLocation,
  refreshAccessToken,
} from "@/lib/oauth/service";

export const dynamic = "force-dynamic";

/** OAuth token endpoint: authorization_code (PKCE) and refresh_token grants. */
export async function POST(req: Request) {
  try {
    const body = await readOAuthBody(req);
    const location = getCoarseLocation(req);
    await cleanupExpiredOAuthRows();

    switch (body.grant_type) {
      case "authorization_code":
        return oauthJson(
          await exchangeAuthorizationCode({
            code: body.code || "",
            codeVerifier: body.code_verifier || "",
            clientId: body.client_id || "",
            redirectUri: body.redirect_uri || "",
            resource: body.resource,
            location,
          })
        );
      case "refresh_token":
        return oauthJson(
          await refreshAccessToken({
            refreshToken: body.refresh_token || "",
            clientId: body.client_id || "",
            resource: body.resource,
            location,
          })
        );
      default:
        throw new OAuthError("unsupported_grant_type", "Supported grant types: authorization_code, refresh_token.");
    }
  } catch (err) {
    return oauthErrorResponse(err);
  }
}

export const OPTIONS = corsPreflight;
