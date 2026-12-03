import { NextResponse } from "next/server";
import { corsPreflight, OAUTH_CORS_HEADERS, oauthErrorResponse, readOAuthBody } from "@/lib/oauth/http";
import { revokeToken } from "@/lib/oauth/service";

export const dynamic = "force-dynamic";

/**
 * RFC 7009 token revocation. Always 200 for well-formed requests, whether or not
 * the token existed, so it can't be used to probe for valid tokens.
 */
export async function POST(req: Request) {
  try {
    const body = await readOAuthBody(req);
    await revokeToken(body.token || "", body.client_id || null);
    return new NextResponse(null, { status: 200, headers: OAUTH_CORS_HEADERS });
  } catch (err) {
    return oauthErrorResponse(err);
  }
}

export const OPTIONS = corsPreflight;
