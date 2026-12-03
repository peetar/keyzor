import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { authenticateAgentRequest } from "@/lib/services/lifecycle-service";
import { readSkillVersion } from "@/lib/api/skill-version";
import { TOKEN_PREFIX, getPublicBaseUrl, getResourceAudiences } from "@/lib/oauth/config";
import { getCoarseLocation, validateAccessToken } from "@/lib/oauth/service";
import type { AgentScope } from "@/lib/oauth/config";

export interface CallerGrant {
  id: string;
  label: string;
  scopes: AgentScope[];
  allProjects: boolean;
  projectIds: string[];
}

export interface ResolvedCaller {
  userId: string;
  name?: string;
  email?: string;
  /**
   * session: signed-in browser user
   * api_key: legacy kz_live_ key (retired in Phase 4)
   * agent_token: OAuth access token (kzat_) tied to a scoped grant
   */
  authType: "session" | "api_key" | "agent_token";
  grant?: CallerGrant;
}

export interface ResolveCallerOptions {
  /**
   * Accept OAuth agent tokens (kzat_). Off by default so owner/admin routes
   * (invites, collaborators, renames, keys...) can never be reached by an agent
   * token: a route has to opt in explicitly.
   */
  agentTokens?: boolean;
  /** Which resource the token must be bound to. Defaults to the REST API. */
  audience?: "api" | "mcp";
}

function readBearer(authHeader: string): string {
  return authHeader.replace(/^Bearer\s+/i, "").trim();
}

/** Resolves an OAuth access token into a caller, or null if invalid / wrong audience. */
export async function resolveAgentTokenCaller(
  req: Request,
  rawToken: string,
  audience: "api" | "mcp"
): Promise<ResolvedCaller | null> {
  const audiences = getResourceAudiences(getPublicBaseUrl(req));
  const ctx = await validateAccessToken(rawToken, audiences[audience], getCoarseLocation(req));
  if (!ctx) return null;
  const [user] = await db
    .select({ name: schema.users.name, email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, ctx.userId));
  const userName = user?.name || user?.email || "User";
  return {
    userId: ctx.userId,
    name: `${userName} via ${ctx.label}`,
    email: user?.email || "",
    authType: "agent_token",
    grant: {
      id: ctx.grantId,
      label: ctx.label,
      scopes: ctx.scopes,
      allProjects: ctx.allProjects,
      projectIds: ctx.projectIds,
    },
  };
}

/**
 * Resolves the authenticated caller from either:
 * 1. Bearer token in the Authorization header (OAuth agent token or legacy API key)
 * 2. NextAuth cookie session (for browser users)
 *
 * Returns null if the caller is not authenticated.
 * NEVER falls back to any hardcoded or default user.
 */
export async function resolveCaller(
  req: Request,
  options: ResolveCallerOptions = {}
): Promise<ResolvedCaller | null> {
  const authHeader = req.headers.get("authorization");
  if (authHeader) {
    const raw = readBearer(authHeader);
    if (raw.startsWith(TOKEN_PREFIX.access)) {
      if (!options.agentTokens) return null;
      return resolveAgentTokenCaller(req, raw, options.audience ?? "api");
    }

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
  actorUserId: string;
  grantId: string | null;
} {
  const isAgent = caller.authType !== "session";
  return {
    actorName: caller.name || (isAgent ? "Agent" : "Architect"),
    actorType: isAgent ? "agent" : "human",
    actorUserId: caller.userId,
    grantId: caller.grant?.id ?? null,
  };
}
