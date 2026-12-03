import { NextResponse, type NextRequest } from "next/server";
import { buildLegacyKeyRetiredBody, getRequestBaseUrl, hasLegacyKeyBearer } from "@/lib/api/skill-version";

/**
 * Phase 4: kz_live_ API keys are retired. Any REST call that still sends one gets
 * a 401 telling the agent how the user can reconnect, instead of a bare
 * "authentication required". (/mcp and /hello handle it in their own routes.)
 */
export function middleware(req: NextRequest) {
  if (!hasLegacyKeyBearer(req.headers)) return NextResponse.next();
  return NextResponse.json(buildLegacyKeyRetiredBody(getRequestBaseUrl(req)), {
    status: 401,
    headers: { "X-Keyzor-Protocol": "KEYZOR-Instructional-API/1.0", "Cache-Control": "no-store" },
  });
}

export const config = {
  matcher: ["/api/v1/:path*"],
};
