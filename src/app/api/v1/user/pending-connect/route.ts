import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/api/session-only";
import { OAuthError } from "@/lib/oauth/errors";
import { setPendingConnectProject } from "@/lib/oauth/project-agents";

export const dynamic = "force-dynamic";

/** POST { projectId }: pre-select this project on the next agent consent screen. Session only. */
export async function POST(req: Request) {
  const caller = await requireSessionUser(req);
  if ("response" in caller) return caller.response;
  const body = (await req.json().catch(() => ({}))) as { projectId?: unknown };
  if (typeof body.projectId !== "string") {
    return NextResponse.json({ ok: false, error: "'projectId' is required." }, { status: 400 });
  }
  try {
    await setPendingConnectProject(caller.userId, body.projectId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof OAuthError) return NextResponse.json({ ok: false, error: err.description }, { status: err.status });
    return NextResponse.json({ ok: false, error: "Unexpected error." }, { status: 500 });
  }
}
