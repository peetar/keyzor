import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/api/session-only";
import { OAuthError } from "@/lib/oauth/errors";
import { revokeConnectedAgent, updateConnectedAgent } from "@/lib/oauth/service";

export const dynamic = "force-dynamic";

function errorResponse(err: unknown) {
  if (err instanceof OAuthError) {
    return NextResponse.json({ ok: false, error: err.description }, { status: err.status === 400 ? 400 : err.status });
  }
  return NextResponse.json({ ok: false, error: "Unexpected error." }, { status: 500 });
}

/** PATCH: change an agent's label, permissions, or projects. Session only. */
export async function PATCH(req: Request, context: { params: Promise<{ grantId: string }> }) {
  const caller = await requireSessionUser(req);
  if ("response" in caller) return caller.response;
  try {
    const { grantId } = await context.params;
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    await updateConnectedAgent(caller.userId, grantId, {
      label: typeof body.label === "string" ? body.label : undefined,
      scopes: Array.isArray(body.scopes) ? body.scopes.map(String) : undefined,
      allProjects: typeof body.allProjects === "boolean" ? body.allProjects : undefined,
      projectIds: Array.isArray(body.projectIds) ? body.projectIds.map(String) : undefined,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}

/** DELETE: revoke an agent. All its tokens stop working immediately. Session only. */
export async function DELETE(req: Request, context: { params: Promise<{ grantId: string }> }) {
  const caller = await requireSessionUser(req);
  if ("response" in caller) return caller.response;
  try {
    const { grantId } = await context.params;
    await revokeConnectedAgent(caller.userId, grantId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
