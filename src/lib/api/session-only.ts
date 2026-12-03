import { NextResponse } from "next/server";
import { auth } from "@/auth";

/**
 * For routes that manage credentials (agent grants, API keys). Only a signed-in
 * browser session may call them; any Authorization header is refused outright,
 * so an agent token or API key can never manage agent access (spec §5.1).
 */
export async function requireSessionUser(
  req: Request
): Promise<{ userId: string } | { response: NextResponse }> {
  if (req.headers.get("authorization")) {
    return {
      response: NextResponse.json(
        { ok: false, error: "This endpoint can only be used from the KEYZOR dashboard while signed in." },
        { status: 403 }
      ),
    };
  }
  const session = await auth();
  if (!session?.user?.id) {
    return { response: NextResponse.json({ ok: false, error: "Sign in required." }, { status: 401 }) };
  }
  return { userId: session.user.id };
}
