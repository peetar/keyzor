import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/api/session-only";
import { listConnectedAgents } from "@/lib/oauth/service";

export const dynamic = "force-dynamic";

/** GET: the signed-in user's connected agents. Session only. */
export async function GET(req: Request) {
  const caller = await requireSessionUser(req);
  if ("response" in caller) return caller.response;
  return NextResponse.json({ ok: true, agents: await listConnectedAgents(caller.userId) });
}
