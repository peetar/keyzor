import { auth } from "@/auth";
import { authenticateAgentRequest } from "@/lib/services/lifecycle-service";
import { readSkillVersion } from "@/lib/api/skill-version";

export interface ResolvedCaller {
  userId: string;
  name?: string;
  email?: string;
  authType: "session" | "api_key";
}

/**
 * Resolves the authenticated caller from either:
 * 1. Bearer API key in Authorization header (for coding agents)
 * 2. NextAuth cookie session (for browser users)
 *
 * Returns null if the caller is not authenticated.
 * NEVER falls back to any hardcoded or default user.
 */
export async function resolveCaller(req: Request): Promise<ResolvedCaller | null> {
  const authHeader = req.headers.get("authorization");
  if (authHeader) {
    // Record which skill version this key's agent is running (0 = no version header)
    const agentAuth = await authenticateAgentRequest(authHeader, {
      skillVersion: readSkillVersion(req) ?? 0,
    });
    if (agentAuth.valid && agentAuth.userId) {
      const displayName = agentAuth.userName
        ? `${agentAuth.userName} (${agentAuth.keyName})`
        : agentAuth.keyName;
      return {
        userId: agentAuth.userId,
        name: displayName,
        email: agentAuth.userEmail || "",
        authType: "api_key",
      };
    }
    // Bearer header was provided but is invalid or expired
    return null;
  }

  try {
    const session = await auth();
    if (session?.user?.id) {
      return {
        userId: session.user.id,
        name: session.user.name || undefined,
        email: session.user.email || undefined,
        authType: "session",
      };
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Activity-log attribution is always derived from the authenticated caller.
 * Request bodies may not set actorName/actorType: doing so would let any caller
 * write any name into a project's audit trail.
 */
export function getCallerAttribution(caller: ResolvedCaller): {
  actorName: string;
  actorType: "agent" | "human";
} {
  const isAgent = caller.authType === "api_key";
  return {
    actorName: caller.name || (isAgent ? "Agent" : "Architect"),
    actorType: isAgent ? "agent" : "human",
  };
}
