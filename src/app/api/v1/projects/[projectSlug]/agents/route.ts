import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/api/session-only";
import { OAuthError } from "@/lib/oauth/errors";
import { addProjectToAgent, getProjectAgents } from "@/lib/oauth/project-agents";

export const dynamic = "force-dynamic";

function errorResponse(err: unknown) {
  if (err instanceof OAuthError) return NextResponse.json({ ok: false, error: err.description }, { status: err.status });
  return NextResponse.json({ ok: false, error: "Unexpected error." }, { status: 500 });
}

/** GET: the signed-in user's agents for this project (Agents button + panel). Session only. */
export async function GET(req: Request, context: { params: Promise<{ projectSlug: string }> }) {
  const caller = await requireSessionUser(req);
  if ("response" in caller) return caller.response;
  try {
    const { projectSlug } = await context.params;
    return NextResponse.json({ ok: true, ...(await getProjectAgents(caller.userId, projectSlug)) });
  } catch (err) {
    return errorResponse(err);
  }
}

/** POST { grantId }: add this project to one of the user's existing agents. Session only. */
export async function POST(req: Request, context: { params: Promise<{ projectSlug: string }> }) {
  const caller = await requireSessionUser(req);
  if ("response" in caller) return caller.response;
  try {
    const { projectSlug } = await context.params;
    const body = (await req.json().catch(() => ({}))) as { grantId?: unknown };
    if (typeof body.grantId !== "string") {
      return NextResponse.json({ ok: false, error: "'grantId' is required." }, { status: 400 });
    }
    await addProjectToAgent(caller.userId, body.grantId, projectSlug);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
