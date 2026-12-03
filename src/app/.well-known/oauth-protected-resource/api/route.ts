import { getPublicBaseUrl } from "@/lib/oauth/config";
import { buildProtectedResourceMetadata, corsPreflight, oauthJson } from "@/lib/oauth/http";

export const dynamic = "force-dynamic";

/** RFC 9728 metadata for the resource <base>/api (REST API, used by the CLI). */
export async function GET(req: Request) {
  return oauthJson(buildProtectedResourceMetadata(getPublicBaseUrl(req), "api"));
}

export const OPTIONS = corsPreflight;
