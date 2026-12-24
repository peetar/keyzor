import { NextResponse } from "next/server";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { AmbiguousRefError, getProjectPermission } from "@/lib/services/lifecycle-service";
import type { AgentScope } from "@/lib/oauth/config";
import type { ResolvedCaller } from "@/lib/api/auth-helper";

type Permission = Awaited<ReturnType<typeof getProjectPermission>>;
type Project = NonNullable<Permission["project"]>;

export type ProjectAccessResult =
  | { ok: true; project: Project; role: "owner" | "editor" }
  | { ok: false; status: 403 | 404 | 409; error: string };

/** True when an agent caller's grant includes the scope (session / legacy key callers always pass). */
export function callerHasScope(caller: ResolvedCaller, scope: AgentScope): boolean {
  if (caller.authType !== "agent_token") return true;
  return !!caller.grant?.scopes.includes(scope);
}

/** True when an agent caller's grant covers the project (session / legacy key callers always pass). */
export function grantCoversProject(caller: ResolvedCaller, projectId: string): boolean {
  if (caller.authType !== "agent_token") return true;
  return !!caller.grant && (caller.grant.allProjects || caller.grant.projectIds.includes(projectId));
}

/**
 * Effective permission (spec §5.2):
 *   the user's live role on the project permits it
 *   AND (agent callers) the scope is granted
 *   AND (agent callers) the grant covers the project.
 * Grant activity and token audience were already checked when the caller was resolved.
 * Because the role is checked live, removing a collaborator also cuts off their agents.
 */
export async function authorizeProjectAction(
  caller: ResolvedCaller,
  projectIdOrSlug: string,
  scope: AgentScope
): Promise<ProjectAccessResult> {
  let perm: Permission;
  try {
    perm = await getProjectPermission(projectIdOrSlug, caller.userId);
  } catch (e) {
    if (e instanceof AmbiguousRefError) return { ok: false, status: 409, error: e.message };
    throw e;
  }
  if (!perm.project) return { ok: false, status: 404, error: `Project '${projectIdOrSlug}' not found.` };
  if (!perm.hasAccess || !perm.role) {
    return { ok: false, status: 403, error: `Access denied to project '${projectIdOrSlug}'.` };
  }
  if (!grantCoversProject(caller, perm.project.id)) {
    return {
      ok: false,
      status: 403,
      error: `This agent connection isn't allowed to access '${perm.project.slug}'. Ask the user to add the project to this agent in Keyzor (Agents button or Account → Connected agents).`,
    };
  }
  if (!callerHasScope(caller, scope)) {
    return {
      ok: false,
      status: 403,
      error: `This agent connection lacks the '${scope}' permission. Ask the user to grant it in Keyzor → Account → Connected agents.`,
    };
  }
  return { ok: true, project: perm.project, role: perm.role };
}

/** authorizeProjectAction for REST routes: returns either the project or a ready JSON error response. */
export async function authorizeProjectRequest(
  caller: ResolvedCaller,
  projectIdOrSlug: string,
  scope: AgentScope
): Promise<{ project: Project; role: "owner" | "editor"; response?: undefined } | { response: NextResponse }> {
  const result = await authorizeProjectAction(caller, projectIdOrSlug, scope);
  if (!result.ok) return { response: NextResponse.json({ ok: false, error: result.error }, { status: result.status }) };
  return { project: result.project, role: result.role };
}

/** Scope-only check for REST routes that aren't tied to one project (e.g. creating a project). */
export function requireScope(caller: ResolvedCaller, scope: AgentScope): NextResponse | null {
  if (callerHasScope(caller, scope)) return null;
  return NextResponse.json(
    { ok: false, error: `This agent connection lacks the '${scope}' permission.` },
    { status: 403 }
  );
}

/** A project an agent creates is added to its grant so it can keep working on it (spec §5.1). */
export async function addProjectToCallerGrant(caller: ResolvedCaller, projectId: string): Promise<void> {
  if (caller.authType !== "agent_token" || !caller.grant || caller.grant.allProjects) return;
  await db
    .insert(schema.agentGrantProjects)
    .values({ grantId: caller.grant.id, projectId })
    .onConflictDoNothing();
  caller.grant.projectIds.push(projectId);
}

/**
 * Project view for agent connections: drops owner-administration data (invite
 * codes, collaborator list, access requests) that agents may never manage (spec §5.1).
 */
export function toAgentProjectView<T extends Record<string, unknown>>(project: T) {
  const {
    inviteCode: _inviteCode,
    invites: _invites,
    collaborators: _collaborators,
    pendingRequests: _pendingRequests,
    pendingRequestsCount: _pendingRequestsCount,
    encryptedShareToken: _encryptedShareToken,
    ownerEmail: _ownerEmail,
    ...rest
  } = project as Record<string, unknown>;
  return rest;
}
