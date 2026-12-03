import { getPublicBaseUrl } from "@/lib/oauth/config";
import { createDeviceAuthorization } from "@/lib/oauth/device";
import { corsPreflight, oauthErrorResponse, oauthJson, readOAuthBody } from "@/lib/oauth/http";
import { RATE_LIMITS, enforceRateLimit, getClientIp } from "@/lib/oauth/rate-limit";
import { getCoarseLocation } from "@/lib/oauth/service";

export const dynamic = "force-dynamic";

/** RFC 8628 §3.1 device authorization request (keyzor CLI only). */
export async function POST(req: Request) {
  try {
    await enforceRateLimit(RATE_LIMITS.deviceAuthorization, getClientIp(req.headers));
    const body = await readOAuthBody(req);
    return oauthJson(
      await createDeviceAuthorization({
        clientId: body.client_id || "",
        resource: body.resource,
        deviceName: body.device_name,
        location: getCoarseLocation(req),
        baseUrl: getPublicBaseUrl(req),
      })
    );
  } catch (err) {
    return oauthErrorResponse(err);
  }
}

export const OPTIONS = corsPreflight;
