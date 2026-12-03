import { DEVICE_CODE_GRANT_TYPE } from "@/lib/oauth/config";
import { pollDeviceToken } from "@/lib/oauth/device";
import { OAuthError } from "@/lib/oauth/errors";
import { corsPreflight, oauthErrorResponse, oauthJson, readOAuthBody } from "@/lib/oauth/http";
import { RATE_LIMITS, cleanupRateLimits, enforceRateLimit, getClientIp } from "@/lib/oauth/rate-limit";
import {
  cleanupExpiredOAuthRows,
  exchangeAuthorizationCode,
  getCoarseLocation,
  refreshAccessToken,
} from "@/lib/oauth/service";

export const dynamic = "force-dynamic";

/** OAuth token endpoint: authorization_code (PKCE), refresh_token, and device_code grants. */
export async function POST(req: Request) {
  try {
    await enforceRateLimit(RATE_LIMITS.token, getClientIp(req.headers));
    const body = await readOAuthBody(req);
    const location = getCoarseLocation(req);
    await cleanupExpiredOAuthRows();
    await cleanupRateLimits();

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
      case DEVICE_CODE_GRANT_TYPE:
        return oauthJson(
          await pollDeviceToken({
            deviceCode: body.device_code || "",
            clientId: body.client_id || "",
            location,
          })
        );
      default:
        throw new OAuthError(
          "unsupported_grant_type",
          `Supported grant types: authorization_code, refresh_token, ${DEVICE_CODE_GRANT_TYPE}.`
        );
    }
  } catch (err) {
    return oauthErrorResponse(err);
  }
}

export const OPTIONS = corsPreflight;
