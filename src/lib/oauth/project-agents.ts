/**
 * Data for the per-project Agents button, one-time pop-up, and panel (spec §4.5).
 * Session-only: callers must already have checked the signed-in user.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, ensureDatabaseReady } from "@/db";
import * as schema from "@/db/schema";
import { getProjectPermission, listApiKeys } from "@/lib/services/lifecycle-service";
import { listConnectedAgents, type ConnectedAgent } from "@/lib/oauth/service";
import { OAuthError } from "@/lib/oauth/errors";
import { PENDING_CONNECT_TTL_MS } from "@/lib/oauth/config";

const STALE_MS = 30 * 24 * 60 * 60 * 1000;
const EXPIRY_WARNING_MS = 14 * 24 * 60 * 60 * 1000;

export interface ProjectAgent extends ConnectedAgent {
  lastAction: { action: string; details: string; createdAt: string } | null;
  stale: boolean;
  expiresSoon: boolean;
}

export interface ProjectAgentsData {
  project: { id: string; slug: string; name: string };
  agents: ProjectAgent[];
  otherAgents: ConnectedAgent[];
  legacyKeyCount: number;
  summary: { count: number; staleCount: number; expiringCount: number };
  showNudge: boolean;
}

function coversProject(agent: ConnectedAgent, projectId: string): boolean {
  return agent.allProjects || agent.projects.some((p) => p.id === projectId);
}

export async function getProjectAgents(userId: string, projectIdOrSlug: string): Promise<ProjectAgentsData> {
  await ensureDatabaseReady();
  const perm = await getProjectPermission(projectIdOrSlug, userId);
  if (!perm.project || !perm.hasAccess) throw new OAuthError("not_found", "Project not found.", 404);
  const project = perm.project;

  const [all, keys, [user]] = await Promise.all([
    listConnectedAgents(userId),
    listApiKeys(userId),
    db.select({ seen: schema.users.agentNudgeSeenAt }).from(schema.users).where(eq(schema.users.id, userId)),
  ]);

  const active = all.filter((a) => a.active);
  const onProject = active.filter((a) => coversProject(a, project.id));
  const otherAgents = active.filter((a) => !coversProject(a, project.id));

  const lastActions = new Map<string, ProjectAgent["lastAction"]>();
  if (onProject.length > 0) {
    const logs = await db
      .select({
        grantId: schema.activityLogs.grantId,
        action: schema.activityLogs.action,
        details: schema.activityLogs.details,
        createdAt: schema.activityLogs.createdAt,
      })
      .from(schema.activityLogs)
      .where(
        and(
          eq(schema.activityLogs.projectId, project.id),
          inArray(schema.activityLogs.grantId, onProject.map((a) => a.id))
        )
      )
      .orderBy(desc(schema.activityLogs.createdAt))
      .limit(200);
    for (const log of logs) {
      if (log.grantId && !lastActions.has(log.grantId)) {
        lastActions.set(log.grantId, { action: log.action, details: log.details, createdAt: log.createdAt.toISOString() });
      }
    }
  }

  const now = Date.now();
  const agents: ProjectAgent[] = onProject.map((a) => ({
    ...a,
    lastAction: lastActions.get(a.id) ?? null,
    stale: !a.lastUsedAt || now - new Date(a.lastUsedAt).getTime() > STALE_MS,
    expiresSoon: new Date(a.expiresAt).getTime() - now < EXPIRY_WARNING_MS,
  }));

  // Revoked keys are deleted, so every remaining unexpired key is live.
  const legacyKeyCount = keys.filter((k) => !k.expiresAt || k.expiresAt.getTime() > now).length;

  return {
    project: { id: project.id, slug: project.slug, name: project.name },
    agents,
    otherAgents,
    legacyKeyCount,
    summary: {
      count: agents.length,
      staleCount: agents.filter((a) => a.stale).length,
      expiringCount: agents.filter((a) => a.expiresSoon).length,
    },
    showNudge: agents.length === 0 && !user?.seen,
  };
}

/** "Add to this project": extends an existing grant without re-running OAuth. */
export async function addProjectToAgent(userId: string, grantId: string, projectIdOrSlug: string): Promise<void> {
  await ensureDatabaseReady();
  const perm = await getProjectPermission(projectIdOrSlug, userId);
  if (!perm.project || !perm.hasAccess) throw new OAuthError("not_found", "Project not found.", 404);
  const [grant] = await db
    .select()
    .from(schema.agentGrants)
    .where(and(eq(schema.agentGrants.id, grantId), eq(schema.agentGrants.userId, userId)));
  if (!grant || grant.revokedAt) throw new OAuthError("not_found", "Agent connection not found.", 404);
  if (grant.allProjects) return;
  await db
    .insert(schema.agentGrantProjects)
    .values({ grantId: grant.id, projectId: perm.project.id })
    .onConflictDoNothing();
}

export async function markAgentNudgeSeen(userId: string): Promise<void> {
  await ensureDatabaseReady();
  await db.update(schema.users).set({ agentNudgeSeenAt: new Date() }).where(eq(schema.users.id, userId));
}

/**
 * Remembers which project the user was looking at when they went to connect an
 * agent, so the consent screen pre-selects it (spec §4.3, decided 2026-12-02).
 */
export async function setPendingConnectProject(userId: string, projectIdOrSlug: string): Promise<void> {
  await ensureDatabaseReady();
  const perm = await getProjectPermission(projectIdOrSlug, userId);
  if (!perm.project || !perm.hasAccess) throw new OAuthError("not_found", "Project not found.", 404);
  await db
    .update(schema.users)
    .set({
      pendingConnectProjectId: perm.project.id,
      pendingConnectExpiresAt: new Date(Date.now() + PENDING_CONNECT_TTL_MS),
    })
    .where(eq(schema.users.id, userId));
}
