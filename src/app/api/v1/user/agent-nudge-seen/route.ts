import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/api/session-only";
import { markAgentNudgeSeen } from "@/lib/oauth/project-agents";

export const dynamic = "force-dynamic";

/** POST: records that the one-time "connect an agent" pop-up was seen (spec §4.5). Session only. */
export async function POST(req: Request) {
  const caller = await requireSessionUser(req);
  if ("response" in caller) return caller.response;
  await markAgentNudgeSeen(caller.userId);
  return NextResponse.json({ ok: true });
}
