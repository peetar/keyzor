import { getPublicBaseUrl } from "@/lib/oauth/config";
import { buildAuthorizationServerMetadata, corsPreflight, oauthJson } from "@/lib/oauth/http";

export const dynamic = "force-dynamic";

/** RFC 8414 authorization server metadata. */
export async function GET(req: Request) {
  return oauthJson(buildAuthorizationServerMetadata(getPublicBaseUrl(req)));
}

export const OPTIONS = corsPreflight;
