import crypto from "crypto";
import { eq, asc, desc, and, or, inArray, sql } from "drizzle-orm";
import {
  db,
  ensureDatabaseReady,
  reconcileLegacyDefaultUserAssets,
  DEFAULT_USER_ID,
  isPlaceholderEmail,
} from "@/db";
import * as schema from "@/db/schema";
import {
  createEncryptedShareToken,
  verifyEncryptedShareToken,
} from "@/lib/crypto";

export interface FeatureLinkInput {
  stageId?: string;
  label: string;
  url?: string;
  linkType?: string;
  content?: string;
  filename?: string;
}

export interface FeatureDocumentRecord {
  id: string;
  featureId: string;
  projectId: string;
  filename: string;
  title: string;
  content: string;
  sizeBytes: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface EnrichedStage {
  id: string;
  featureId: string;
  name: string;
  sortOrder: number;
  status: string;
  owner: string;
  plannedStartDate: string | null;
  plannedEndDate: string | null;
  actualStartDate: string | null;
  actualEndDate: string | null;
  agentInstructions: string;
  proactiveTrigger: string;
  notes: string;
  links: Array<{
    id: string;
    label: string;
    url: string;
    linkType: string;
    createdBy: string;
    documentId?: string | null;
    isHosted?: boolean;
    rawUrl?: string | null;
  }>;
}

export interface FourQuestionsStatus {
  where: {
    stageId: string | null;
    stageName: string;
    stageIndex: number;
    totalStages: number;
    percentComplete: number;
  };
  who: string;
  whenWantDone: string | null;
  whenExpectDone: string | null;
  scheduleVarianceDays: number | null; // negative = early, 0 = on track, positive = slipping days
  scheduleHealth: "on_track" | "early" | "slipping" | "unscheduled";
}

export interface EnrichedFeature {
  id: string;
  projectId: string;
  slug: string;
  title: string;
  summary: string;
  status: string;
  priority: string;
  currentStageId: string | null;
  currentOwner: string;
  targetDate: string | null;
  expectedDate: string | null;
  fourQuestions: FourQuestionsStatus;
  stages: EnrichedStage[];
  links: Array<{
    id: string;
    stageId: string | null;
    label: string;
    url: string;
    linkType: string;
    createdBy: string;
    documentId?: string | null;
    isHosted?: boolean;
    rawUrl?: string | null;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectCollaboratorInfo {
  id: string;
  userId: string;
  name: string;
  email: string;
  image: string | null;
  role: "owner" | "editor";
  joinedAt: string;
}

export interface ProjectAccessRequestInfo {
  id: string;
  projectId: string;
  userId: string;
  userName: string;
  userEmail: string;
  userImage: string | null;
  status: string;
  createdAt: string;
}

export interface ProjectInviteInfo {
  id: string;
  code: string;
  isActive: boolean;
  usesCount: number;
  createdAt: string;
  expiresAt: string | null;
  isExpired: boolean;
}

export interface EnrichedProject {
  id: string;
  ownerId: string;
  ownerName?: string;
  ownerEmail?: string;
  ownerUsername?: string;
  creatorSlug?: string;
  userRole?: "owner" | "editor" | null;
  slug: string;
  /** Full unique name: owner/project. */
  ref: string;
  name: string;
  description: string;
  type: schema.ProjectType;
  shareEnabled: boolean;
  encryptedShareToken: string;
  inviteCode?: string;
  invites?: ProjectInviteInfo[];
  collaborators?: ProjectCollaboratorInfo[];
  pendingRequests?: ProjectAccessRequestInfo[];
  pendingRequestsCount?: number;
  defaultStages: schema.StageTemplateItem[];
  features: EnrichedFeature[];
  recentActivity: Array<{
    id: string;
    featureId: string | null;
    actorType: string;
    actorName: string;
    action: string;
    details: string;
    createdAt: string;
  }>;
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(startIso: string, days: number): string {
  const d = new Date(`${startIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function computeFourQuestions(
  feature: typeof schema.features.$inferSelect,
  stages: EnrichedStage[]
): FourQuestionsStatus {
  const totalStages = stages.length || 1;
  const activeIdx = stages.findIndex((s) => s.id === feature.currentStageId);
  const completedCount = stages.filter((s) => s.status === "completed").length;
  const currentStage =
    activeIdx >= 0
      ? stages[activeIdx]
      : stages.find((s) => s.status === "in_progress") || stages[0];

  const stageIndex = currentStage ? currentStage.sortOrder : 0;
  const percentComplete =
    feature.status === "completed"
      ? 100
      : Math.round((completedCount / totalStages) * 100);

  let scheduleVarianceDays: number | null = null;
  let scheduleHealth: FourQuestionsStatus["scheduleHealth"] = "unscheduled";

  if (feature.targetDate && feature.expectedDate) {
    const t = new Date(`${feature.targetDate}T00:00:00Z`).getTime();
    const e = new Date(`${feature.expectedDate}T00:00:00Z`).getTime();
    if (!Number.isNaN(t) && !Number.isNaN(e)) {
      scheduleVarianceDays = Math.round((e - t) / (1000 * 60 * 60 * 24));
      if (scheduleVarianceDays > 0) {
        scheduleHealth = "slipping";
      } else if (scheduleVarianceDays < 0) {
        scheduleHealth = "early";
      } else {
        scheduleHealth = "on_track";
      }
    }
  } else if (feature.targetDate || feature.expectedDate) {
    scheduleHealth = "on_track";
  }

  return {
    where: {
      stageId: currentStage?.id ?? null,
      stageName: currentStage?.name ?? "Unstaged",
      stageIndex,
      totalStages: stages.length,
      percentComplete,
    },
    who: feature.currentOwner || currentStage?.owner || "Unassigned",
    whenWantDone: feature.targetDate ?? null,
    whenExpectDone: feature.expectedDate ?? null,
    scheduleVarianceDays,
    scheduleHealth,
  };
}

function generateInviteCode(): string {
  const chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const bytes = crypto.randomBytes(10);
  let p1 = "";
  let p2 = "";
  for (let i = 0; i < 5; i++) p1 += chars[bytes[i] % chars.length];
  for (let i = 5; i < 10; i++) p2 += chars[bytes[i] % chars.length];
  return `KZ-${p1}-${p2}`;
}

export async function listProjects(forUserId?: string): Promise<EnrichedProject[]> {
  await ensureDatabaseReady();
  if (!forUserId) {
    return [];
  }

  let allProjects: Array<typeof schema.projects.$inferSelect> = [];

  const owned = await db
    .select()
    .from(schema.projects)
    .where(eq(schema.projects.ownerId, forUserId));

  const memberCollabs = await db
    .select({ projectId: schema.projectCollaborators.projectId })
    .from(schema.projectCollaborators)
    .where(eq(schema.projectCollaborators.userId, forUserId));

  const memberIds = memberCollabs.map((m) => m.projectId);
  let memberProjects: Array<typeof schema.projects.$inferSelect> = [];
  if (memberIds.length > 0) {
    memberProjects = await db
      .select()
      .from(schema.projects)
      .where(inArray(schema.projects.id, memberIds));
  }

  const map = new Map<string, typeof schema.projects.$inferSelect>();
  for (const p of owned) map.set(p.id, p);
  for (const p of memberProjects) map.set(p.id, p);
  allProjects = Array.from(map.values()).sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime()
  );

  const results: EnrichedProject[] = [];
  for (const p of allProjects) {
    const enriched = await getProjectByIdOrSlug(p.id, forUserId);
    if (enriched) results.push(enriched);
  }
  return results;
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 48);
}

/** A short slug cut at a word boundary, for names people and agents have to type. */
export function shortSlug(input: string, max = 32): string {
  const full = input.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (full.length <= max) return full;
  const cut = full.slice(0, max + 1);
  const lastBreak = cut.lastIndexOf("-");
  return lastBreak >= 8 ? cut.slice(0, lastBreak) : full.slice(0, max);
}

/** `base`, or `base-2`, `base-3`… if it's taken. */
function firstFreeSlug(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

export function getUserCreatorSlug(user: {
  id: string;
  name?: string | null;
  email?: string | null;
  username?: string | null;
}): string {
  if (user.username && user.username.trim()) {
    return slugify(user.username);
  }
  if (user.id === DEFAULT_USER_ID) {
    return "demo";
  }
  if (user.name && user.name.trim()) {
    const s = slugify(user.name);
    if (s && !s.includes("architect")) return s;
  }
  if (user.email) {
    const prefix = user.email.split("@")[0];
    if (prefix && !isPlaceholderEmail(user.email)) {
      return slugify(prefix);
    }
  }
  return slugify(user.id);
}

export async function getUserById(
  id: string
): Promise<typeof schema.users.$inferSelect | null> {
  await ensureDatabaseReady();
  const rows = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, id));
  return rows[0] || null;
}

export const RESERVED_USERNAMES = new Set([
  "api",
  "admin",
  "dashboard",
  "login",
  "join",
  "hello",
  "start",
  "share",
  "settings",
  "project",
  "projects",
  "feature",
  "features",
  "user",
  "users",
  "demo",
  "root",
  "auth",
  "null",
  "undefined",
  // Top-level routes that exist today or are planned for agent auth v2
  // (docs/plans/KEYZOR_AGENT_AUTH_V2_SPEC.md). Usernames share the URL space via [creator].
  "docs",
  "oauth",
  "device",
  "mcp",
  "well-known",
  ".well-known",
  "connected-agents",
  "account",
  "agents",
  "cli",
]);

export async function generateUniqueUsername(
  desired: string,
  excludeUserId?: string
): Promise<string> {
  await ensureDatabaseReady();
  let base = slugify(desired || "user");
  if (!base || base.length < 2) {
    base = "user";
  }

  let candidate = base;
  if (RESERVED_USERNAMES.has(candidate.toLowerCase())) {
    candidate = `${candidate}-${crypto.randomBytes(2).toString("hex")}`;
  }

  let suffix = 1;
  while (true) {
    const existing = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(
        and(
          sql`LOWER(${schema.users.username}) = ${candidate.toLowerCase()}`,
          excludeUserId ? sql`${schema.users.id} != ${excludeUserId}` : sql`1=1`,
          sql`${schema.users.id} != ${DEFAULT_USER_ID}`
        )
      );

    if (existing.length === 0) {
      return candidate;
    }

    suffix++;
    candidate = `${base}-${suffix}`;
  }
}

export async function updateUsername(
  userId: string,
  newUsername: string
): Promise<{ success: boolean; error?: string; username?: string }> {
  await ensureDatabaseReady();
  const cleaned = slugify(newUsername.trim());
  if (!cleaned || cleaned.length < 2) {
    return {
      success: false,
      error: "Username must be at least 2 characters and contain alphanumeric characters.",
    };
  }

  if (RESERVED_USERNAMES.has(cleaned.toLowerCase())) {
    return {
      success: false,
      error: `'@${cleaned}' is a reserved system route name. Please choose a different handle.`,
    };
  }

  const existing = await db
    .select()
    .from(schema.users)
    .where(
      and(
        sql`LOWER(${schema.users.username}) = ${cleaned.toLowerCase()}`,
        sql`${schema.users.id} != ${userId}`,
        sql`${schema.users.id} != ${DEFAULT_USER_ID}`
      )
    );

  if (existing.length > 0) {
    return {
      success: false,
      error: `Username '@${cleaned}' is already taken by another user.`,
    };
  }

  await db
    .update(schema.users)
    .set({ username: cleaned })
    .where(eq(schema.users.id, userId));

  return { success: true, username: cleaned };
}

/**
 * Loads a project for a /creator/project page. Only projects the user can open
 * are considered, so another user's identical names never get in the way.
 * Older creator aliases still resolve; the page redirects to the current URL.
 */
export async function getProjectByCreatorAndSlug(
  creatorSlug: string,
  projectSlug: string,
  forUserId: string
): Promise<EnrichedProject | null> {
  await ensureDatabaseReady();
  const creator = safeDecode(creatorSlug).trim().toLowerCase();
  const candidates = await findAccessibleBySlug(safeDecode(projectSlug), forUserId);

  const squash = (v: string) => v.toLowerCase().replace(/[-_.]/g, "");
  const aliases = (owner: typeof schema.users.$inferSelect) =>
    [getUserCreatorSlug(owner), owner.id, slugify(owner.name || ""), slugify((owner.email || "").split("@")[0])].map(squash);

  const match =
    candidates.find(({ owner }) => getUserCreatorSlug(owner) === creator) ??
    candidates.find(({ owner }) => aliases(owner).includes(squash(creator))) ??
    (candidates.length === 1 ? candidates[0] : undefined);
  return match ? getProjectByIdOrSlug(match.project.id, forUserId) : null;
}

type ProjectRow = typeof schema.projects.$inferSelect;
type OwnedProject = { project: ProjectRow; owner: typeof schema.users.$inferSelect };

/** A short name that fits several projects. The message lists full names to use instead. */
export class AmbiguousRefError extends Error {}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

async function findBySlug(slug: string): Promise<OwnedProject[]> {
  return db
    .select({ project: schema.projects, owner: schema.users })
    .from(schema.projects)
    .innerJoin(schema.users, eq(schema.projects.ownerId, schema.users.id))
    .where(sql`LOWER(${schema.projects.slug}) = ${slug.trim().toLowerCase()}`)
    .orderBy(asc(schema.projects.createdAt));
}

async function getJoinedProjectIds(userId: string): Promise<Set<string>> {
  const rows = await db
    .select({ projectId: schema.projectCollaborators.projectId })
    .from(schema.projectCollaborators)
    .where(eq(schema.projectCollaborators.userId, userId));
  return new Set(rows.map((r) => r.projectId));
}

async function findAccessibleBySlug(slug: string, userId: string): Promise<OwnedProject[]> {
  const rows = await findBySlug(slug);
  if (rows.length === 0) return [];
  const joined = await getJoinedProjectIds(userId);
  return rows.filter(({ project }) => project.ownerId === userId || joined.has(project.id));
}

/** The full, unique name of a project: `owner/project`. */
export function projectRef(owner: Parameters<typeof getUserCreatorSlug>[0], slug: string): string {
  return `${getUserCreatorSlug(owner)}/${slug}`;
}

/**
 * Resolves a project reference (docs/plans/KEYZOR_KPP_SPEC.md §4):
 *   proj_…          the permanent id
 *   owner/project   the full name, unique across KEYZOR
 *   project         short form: the user's own project, else one shared with them
 *
 * The short form never reaches a stranger's project. A stranger's KPP can't be
 * found by its full name either, so nobody can probe for one.
 */
async function findProjectRow(reference: string, forUserId?: string): Promise<ProjectRow | null> {
  const ref = safeDecode(reference).trim();
  const [byId] = await db.select().from(schema.projects).where(eq(schema.projects.id, ref));
  if (byId) return byId;

  const parts = ref.replace(/^[@/]+/, "").toLowerCase().split("/");
  if (parts.length > 2) return null;

  if (parts.length === 2) {
    const [ownerSlug, slug] = parts;
    const matches = (await findBySlug(slug)).filter(({ owner }) => getUserCreatorSlug(owner) === ownerSlug);
    const joined = forUserId ? await getJoinedProjectIds(forUserId) : new Set<string>();
    const mine = matches.find(({ project }) => project.ownerId === forUserId || joined.has(project.id));
    if (mine) return mine.project;
    // Accounts from before usernames were unique fall back to a display name, which
    // can clash. A real username wins; otherwise don't guess between strangers.
    const visible = matches.filter(({ project }) => project.type !== "kpp");
    const named = visible.filter(({ owner }) => owner.username);
    const pool = named.length > 0 ? named : visible;
    return pool.length === 1 ? pool[0].project : null;
  }

  if (!forUserId) {
    const matches = await findBySlug(parts[0]);
    return matches.length === 1 ? matches[0].project : null;
  }
  const accessible = await findAccessibleBySlug(parts[0], forUserId);
  const own = accessible.find(({ project }) => project.ownerId === forUserId);
  if (own) return own.project;
  if (accessible.length > 1) {
    throw new AmbiguousRefError(
      `Several projects shared with you are called '${parts[0]}'. Use the full name: ${accessible
        .map(({ project, owner }) => projectRef(owner, project.slug))
        .join(", ")}.`
    );
  }
  return accessible[0]?.project ?? null;
}

export async function getProjectByIdOrSlug(
  idOrSlug: string,
  forUserId?: string
): Promise<EnrichedProject | null> {
  await ensureDatabaseReady();
  const project = await findProjectRow(idOrSlug, forUserId);
  if (!project) return null;

  const projectFeatures = await db
    .select()
    .from(schema.features)
    .where(eq(schema.features.projectId, project.id))
    .orderBy(asc(schema.features.createdAt));

  const enrichedFeatures: EnrichedFeature[] = [];
  for (const f of projectFeatures) {
    const enrichedFeature = await getFeatureByIdOrSlug(f.id);
    if (enrichedFeature) enrichedFeatures.push(enrichedFeature);
  }

  const logs = await db
    .select()
    .from(schema.activityLogs)
    .where(eq(schema.activityLogs.projectId, project.id))
    .orderBy(desc(schema.activityLogs.createdAt))
    .limit(20);

  // Fetch owner info
  const ownerRows = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, project.ownerId));
  const owner = ownerRows[0];

  // Fetch collaborators
  const collabRows = await db
    .select({
      id: schema.projectCollaborators.id,
      userId: schema.projectCollaborators.userId,
      role: schema.projectCollaborators.role,
      joinedAt: schema.projectCollaborators.joinedAt,
      userName: schema.users.name,
      userEmail: schema.users.email,
      userImage: schema.users.image,
    })
    .from(schema.projectCollaborators)
    .leftJoin(
      schema.users,
      eq(schema.projectCollaborators.userId, schema.users.id)
    )
    .where(eq(schema.projectCollaborators.projectId, project.id));

  const collaborators: ProjectCollaboratorInfo[] = [
    {
      id: `owner_${project.ownerId}`,
      userId: project.ownerId,
      name: owner?.name || "Project Owner",
      email: owner?.email || "",
      image: owner?.image || null,
      role: "owner",
      joinedAt: project.createdAt.toISOString(),
    },
    ...collabRows.map((c) => ({
      id: c.id,
      userId: c.userId,
      name: c.userName || c.userEmail || "Collaborator",
      email: c.userEmail || "",
      image: c.userImage || null,
      role: (c.role as "owner" | "editor") || "editor",
      joinedAt: c.joinedAt.toISOString(),
    })),
  ];

  // All project invites
  const allInviteRows = await db
    .select()
    .from(schema.projectInvites)
    .where(eq(schema.projectInvites.projectId, project.id))
    .orderBy(desc(schema.projectInvites.createdAt));

  const now = new Date();
  const projectInvitesList: ProjectInviteInfo[] = allInviteRows.map((inv) => {
    const isExpired = Boolean(inv.expiresAt && new Date(inv.expiresAt) < now);
    return {
      id: inv.id,
      code: inv.code,
      isActive: inv.isActive,
      usesCount: inv.usesCount,
      createdAt: inv.createdAt.toISOString(),
      expiresAt: inv.expiresAt ? inv.expiresAt.toISOString() : null,
      isExpired,
    };
  });

  // Determine userRole
  let userRole: "owner" | "editor" | null = null;
  if (forUserId) {
    if (forUserId === project.ownerId) {
      userRole = "owner";
    } else if (collabRows.some((c) => c.userId === forUserId)) {
      userRole = "editor";
    }
  } else {
    userRole = null;
  }

  // If a specific userId was requested and the user has neither owner nor editor role, deny access
  if (forUserId && !userRole) {
    return null;
  }

  const activeNonExpired = projectInvitesList.find(
    (inv) => inv.isActive && !inv.isExpired
  );
  const inviteCode = userRole === "owner" ? activeNonExpired?.code || "" : "";

  // Pending requests if owner
  let pendingRequests: ProjectAccessRequestInfo[] = [];
  if (userRole === "owner") {
    const reqRows = await db
      .select({
        id: schema.projectAccessRequests.id,
        projectId: schema.projectAccessRequests.projectId,
        userId: schema.projectAccessRequests.userId,
        status: schema.projectAccessRequests.status,
        createdAt: schema.projectAccessRequests.createdAt,
        userName: schema.users.name,
        userEmail: schema.users.email,
        userImage: schema.users.image,
      })
      .from(schema.projectAccessRequests)
      .leftJoin(
        schema.users,
        eq(schema.projectAccessRequests.userId, schema.users.id)
      )
      .where(
        and(
          eq(schema.projectAccessRequests.projectId, project.id),
          eq(schema.projectAccessRequests.status, "pending")
        )
      )
      .orderBy(desc(schema.projectAccessRequests.createdAt));

    pendingRequests = reqRows.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      userId: r.userId,
      userName: r.userName || r.userEmail || "User",
      userEmail: r.userEmail || "",
      userImage: r.userImage || null,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  const creatorSlug = owner ? getUserCreatorSlug(owner) : "creator";

  return {
    id: project.id,
    ownerId: project.ownerId,
    ownerName: owner?.name || "Project Owner",
    ownerEmail: owner?.email || "",
    ownerUsername: owner?.username || creatorSlug,
    creatorSlug,
    userRole,
    slug: project.slug,
    ref: `${creatorSlug}/${project.slug}`,
    name: project.name,
    description: project.description,
    type: project.type,
    shareEnabled: project.shareEnabled,
    encryptedShareToken: createEncryptedShareToken(
      project.id,
      project.shareVersion
    ),
    inviteCode,
    invites: projectInvitesList,
    collaborators,
    pendingRequests,
    pendingRequestsCount: pendingRequests.length,
    defaultStages: project.defaultStages ?? schema.DEFAULT_ARCHITECT_STAGES,
    features: enrichedFeatures,
    recentActivity: logs.map((l) => ({
      id: l.id,
      featureId: l.featureId,
      actorType: l.actorType,
      actorName: l.actorName,
      action: l.action,
      details: l.details,
      createdAt: l.createdAt.toISOString(),
    })),
  };
}

export async function getProjectByEncryptedShareToken(
  token: string
): Promise<EnrichedProject | null> {
  await ensureDatabaseReady();
  const payload = verifyEncryptedShareToken(token);
  if (!payload) return null;

  const rows = await db
    .select()
    .from(schema.projects)
    .where(eq(schema.projects.id, payload.projectId));

  const project = rows[0];
  if (!project) return null;
  if (!project.shareEnabled || project.type === "kpp") return null;
  if (project.shareVersion !== payload.shareVersion) return null;

  return getProjectByIdOrSlug(project.id);
}

export async function updateProjectShareSettings(
  projectIdOrSlug: string,
  options: { shareEnabled?: boolean; rotateToken?: boolean }
): Promise<EnrichedProject | null> {
  await ensureDatabaseReady();
  const project = await getProjectByIdOrSlug(projectIdOrSlug);
  if (!project) return null;

  const rows = await db
    .select()
    .from(schema.projects)
    .where(eq(schema.projects.id, project.id));
  const current = rows[0];
  if (!current) return null;
  if (current.type === "kpp") {
    throw new Error("KPPs don't have a public share link. Invite a collaborator instead.");
  }

  const newShareEnabled =
    options.shareEnabled !== undefined
      ? options.shareEnabled
      : current.shareEnabled;
  const newShareVersion = options.rotateToken
    ? `v_${crypto.randomBytes(6).toString("hex")}`
    : current.shareVersion;

  await db
    .update(schema.projects)
    .set({
      shareEnabled: newShareEnabled,
      shareVersion: newShareVersion,
      updatedAt: new Date(),
    })
    .where(eq(schema.projects.id, project.id));

  return getProjectByIdOrSlug(project.id);
}

/**
 * Resolves a feature for a user: its id, `owner/project/feature`, or a short
 * name within one project or the projects the user can open. Callers still
 * authorize the feature's project.
 */
export async function findFeatureForUser(
  reference: string,
  userId: string,
  projectId?: string
): Promise<EnrichedFeature | null> {
  await ensureDatabaseReady();
  const ref = safeDecode(reference).trim();
  const [byId] = await db
    .select({ id: schema.features.id })
    .from(schema.features)
    .where(eq(schema.features.id, ref));
  if (byId) return getFeatureByIdOrSlug(byId.id);

  const parts = ref.replace(/^[@/]+/, "").toLowerCase().split("/");
  if (parts.length === 3) {
    const project = await getProjectPermission(`${parts[0]}/${parts[1]}`, userId);
    if (!project.project || !project.hasAccess) return null;
    return getFeatureByIdOrSlug(parts[2], project.project.id);
  }
  if (parts.length !== 1) return null;
  if (projectId) return getFeatureByIdOrSlug(parts[0], projectId);

  const rows = await db
    .select({ id: schema.features.id, project: schema.projects, owner: schema.users })
    .from(schema.features)
    .innerJoin(schema.projects, eq(schema.features.projectId, schema.projects.id))
    .innerJoin(schema.users, eq(schema.projects.ownerId, schema.users.id))
    .where(eq(schema.features.slug, parts[0]));
  const joined = await getJoinedProjectIds(userId);
  const mine = rows.filter(({ project }) => project.ownerId === userId || joined.has(project.id));
  if (mine.length > 1) {
    throw new AmbiguousRefError(
      `Several features are called '${parts[0]}'. Use one of: ${mine
        .map((m) => `${projectRef(m.owner, m.project.slug)}/${parts[0]} (${m.id})`)
        .join(", ")}.`
    );
  }
  return mine[0] ? getFeatureByIdOrSlug(mine[0].id) : null;
}

export async function getFeatureByIdOrSlug(
  featureIdOrSlug: string,
  projectId?: string
): Promise<EnrichedFeature | null> {
  await ensureDatabaseReady();
  let feature = (
    await db
      .select()
      .from(schema.features)
      .where(eq(schema.features.id, featureIdOrSlug))
  )[0];

  if (!feature) {
    const query = projectId
      ? and(
          eq(schema.features.slug, featureIdOrSlug),
          eq(schema.features.projectId, projectId)
        )
      : eq(schema.features.slug, featureIdOrSlug);
    feature = (await db.select().from(schema.features).where(query))[0];
  }

  if (!feature) return null;

  const stages = await db
    .select()
    .from(schema.featureStages)
    .where(eq(schema.featureStages.featureId, feature.id))
    .orderBy(asc(schema.featureStages.sortOrder));

  const rawLinks = await db
    .select()
    .from(schema.stageLinks)
    .where(eq(schema.stageLinks.featureId, feature.id))
    .orderBy(asc(schema.stageLinks.createdAt));

  // Deduplicate links by URL (keeping the latest updated link for each URL)
  const linkMap = new Map<string, typeof rawLinks[number]>();
  for (const l of rawLinks) {
    const normKey = normalizeUrl(l.url || "").toLowerCase();
    if (!normKey) continue;
    linkMap.set(normKey, l);
  }
  const links = Array.from(linkMap.values());
  const keptIds = new Set(links.map((l) => l.id));
  const duplicateIdsToDelete = rawLinks
    .filter((l) => !keptIds.has(l.id))
    .map((l) => l.id);

  if (duplicateIdsToDelete.length > 0) {
    db.delete(schema.stageLinks)
      .where(inArray(schema.stageLinks.id, duplicateIdsToDelete))
      .catch((err) =>
        console.error("Failed to prune duplicate stageLinks:", err)
      );
  }

  const enrichedStages: EnrichedStage[] = stages.map((s) => ({
    id: s.id,
    featureId: s.featureId,
    name: s.name,
    sortOrder: s.sortOrder,
    status: s.status,
    owner: s.owner,
    plannedStartDate: s.plannedStartDate,
    plannedEndDate: s.plannedEndDate,
    actualStartDate: s.actualStartDate,
    actualEndDate: s.actualEndDate,
    agentInstructions: s.agentInstructions,
    proactiveTrigger: s.proactiveTrigger,
    notes: s.notes,
    links: links
      .filter((l) => l.stageId === s.id)
      .map((l) => ({
        id: l.id,
        label: l.label,
        url: l.url,
        linkType: l.linkType,
        createdBy: l.createdBy,
        documentId: l.documentId || null,
        isHosted: Boolean(l.documentId),
        rawUrl: l.documentId ? `/api/v1/docs/${l.documentId}` : null,
      })),
  }));

  const fourQuestions = computeFourQuestions(feature, enrichedStages);

  return {
    id: feature.id,
    projectId: feature.projectId,
    slug: feature.slug,
    title: feature.title,
    summary: feature.summary,
    status: feature.status,
    priority: feature.priority,
    currentStageId: feature.currentStageId,
    currentOwner: feature.currentOwner,
    targetDate: feature.targetDate,
    expectedDate: feature.expectedDate,
    fourQuestions,
    stages: enrichedStages,
    links: links.map((l) => ({
      id: l.id,
      stageId: l.stageId,
      label: l.label,
      url: l.url,
      linkType: l.linkType,
      createdBy: l.createdBy,
      documentId: l.documentId || null,
      isHosted: Boolean(l.documentId),
      rawUrl: l.documentId ? `/api/v1/docs/${l.documentId}` : null,
    })),
    createdAt:
      feature.createdAt instanceof Date
        ? feature.createdAt.toISOString()
        : String(feature.createdAt || feature.updatedAt),
    updatedAt:
      feature.updatedAt instanceof Date
        ? feature.updatedAt.toISOString()
        : String(feature.updatedAt),
  };
}

/**
 * The KPP made from the "Create a personal project for me" checkbox when an
 * agent is approved. Submitting twice reuses the one made the first time.
 */
export async function ensurePersonalKpp(userId: string): Promise<string> {
  await ensureDatabaseReady();
  const owned = await db
    .select({ id: schema.projects.id, name: schema.projects.name, type: schema.projects.type })
    .from(schema.projects)
    .where(eq(schema.projects.ownerId, userId));
  const names = ["Personal", "Personal to-dos"];
  const existing = owned.find((p) => p.type === "kpp" && names.includes(p.name));
  if (existing) return existing.id;

  const taken = new Set(owned.map((p) => p.name.trim().toLowerCase()));
  const [user] = await db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, userId));
  const project = await createProject({
    name: names.find((n) => !taken.has(n.toLowerCase())) ?? `Personal ${owned.length + 1}`,
    description: "Everyday to-dos, reminders, and goals.",
    type: "kpp",
    ownerId: userId,
    actorName: user?.name || "Owner",
    actorType: "human",
    actorUserId: userId,
  });
  return project.id;
}

export async function createProject(input: {
  name: string;
  description?: string;
  slug?: string;
  type?: schema.ProjectType;
  defaultStages?: schema.StageTemplateItem[];
  actorName?: string;
  actorType?: "agent" | "human";
  actorUserId?: string | null;
  grantId?: string | null;
  ownerId?: string;
}): Promise<EnrichedProject> {
  await ensureDatabaseReady();
  if (!input.ownerId) {
    throw new Error("Field 'ownerId' is required to create a project.");
  }
  const ownerId = input.ownerId;
  const type = input.type ?? "software";
  if (type !== "software" && type !== "kpp") {
    throw new Error("Project type must be 'software' or 'kpp'.");
  }
  const trimmedName = input.name.trim();
  if (!trimmedName) {
    throw new Error("Project name cannot be empty.");
  }

  const existingForOwner = await db
    .select({ name: schema.projects.name, slug: schema.projects.slug })
    .from(schema.projects)
    .where(eq(schema.projects.ownerId, ownerId));
  if (existingForOwner.some((p) => p.name.trim().toLowerCase() === trimmedName.toLowerCase())) {
    throw new Error(
      `A project with name '${trimmedName}' already exists in your workspace.`
    );
  }

  const taken = new Set(existingForOwner.map((p) => p.slug.toLowerCase()));
  const requestedSlug = input.slug ? shortSlug(input.slug) : "";
  if (requestedSlug && taken.has(requestedSlug)) {
    throw new Error(`You already have a project with the short name '${requestedSlug}'.`);
  }
  const id = `proj_${crypto.randomBytes(5).toString("hex")}`;
  const slug = requestedSlug || firstFreeSlug(shortSlug(trimmedName) || (type === "kpp" ? "kpp" : "project"), taken);

  await db.insert(schema.projects).values({
    id,
    ownerId,
    slug,
    name: trimmedName,
    description: input.description ?? "",
    type,
    // KPPs are private: no share link, and no invite code until the owner asks for one.
    shareEnabled: type !== "kpp",
    shareVersion: `v_${crypto.randomBytes(4).toString("hex")}`,
    defaultStages:
      input.defaultStages && input.defaultStages.length > 0
        ? input.defaultStages
        : schema.DEFAULT_ARCHITECT_STAGES,
  });

  if (type !== "kpp") {
    await db.insert(schema.projectInvites).values({
      id: `inv_${crypto.randomBytes(5).toString("hex")}`,
      projectId: id,
      code: generateInviteCode(),
      createdBy: ownerId,
      isActive: true,
      usesCount: 0,
    });
  }

  await db.insert(schema.activityLogs).values({
    id: `act_${crypto.randomBytes(5).toString("hex")}`,
    projectId: id,
    actorType: input.actorType ?? "agent",
    actorName: input.actorName ?? "Architect",
    actorUserId: input.actorUserId ?? null,
    grantId: input.grantId ?? null,
    action: "Created Project",
    details: `Initialized ${type === "kpp" ? "KPP" : "project"} '${input.name}' (${slug}).`,
  });

  const created = await getProjectByIdOrSlug(id);
  if (!created) throw new Error("Failed to load created project");
  return created;
}

export interface CreateFeatureInput {
  projectIdOrSlug: string;
  title: string;
  slug?: string;
  summary?: string;
  currentOwner?: string;
  targetDate?: string;
  expectedDate?: string;
  priority?: string;
  stageName?: string;
  initialStage?: string;
  initialStageName?: string;
  status?: string;
  notes?: string;
  customStages?: Array<{
    name: string;
    owner?: string;
    plannedStartDate?: string;
    plannedEndDate?: string;
    agentInstructions?: string;
    proactiveTrigger?: string;
  }>;
  links?: FeatureLinkInput[];
  actorName?: string;
  actorType?: "agent" | "human";
  actorUserId?: string | null;
  grantId?: string | null;
}

export async function createFeatureWithFlow(
  input: CreateFeatureInput
): Promise<EnrichedFeature> {
  await ensureDatabaseReady();
  const project = await getProjectByIdOrSlug(input.projectIdOrSlug);
  if (!project) {
    throw new Error(`Project '${input.projectIdOrSlug}' not found.`);
  }
  if (project.type === "kpp") {
    throw new Error(`'${project.name}' is a KPP (personal project), which holds items, not features. Use kpp_add.`);
  }

  const featureId = `feat_${crypto.randomBytes(5).toString("hex")}`;
  const siblings = await db
    .select({ slug: schema.features.slug })
    .from(schema.features)
    .where(eq(schema.features.projectId, project.id));
  const slug = firstFreeSlug(
    shortSlug(input.slug || input.title, 48) || "feature",
    new Set(siblings.map((f) => f.slug))
  );

  const stageTemplates =
    input.customStages && input.customStages.length > 0
      ? input.customStages.map((cs, i) => ({
          name: cs.name,
          defaultOwnerRole: cs.owner || input.currentOwner || "Architect / Dev",
          plannedStartDate: cs.plannedStartDate,
          plannedEndDate: cs.plannedEndDate,
          agentInstructions:
            cs.agentInstructions ||
            schema.DEFAULT_ARCHITECT_STAGES[i]?.agentInstructions ||
            "Complete milestone deliverables and update KEYZOR flowchart.",
          proactiveTrigger:
            cs.proactiveTrigger ||
            schema.DEFAULT_ARCHITECT_STAGES[i]?.proactiveTrigger ||
            "When this milestone is reached, ask the user: 'Would you like to update the KEYZOR flowchart?'",
        }))
      : project.defaultStages.map((ds) => ({
          ...ds,
          plannedStartDate: undefined,
          plannedEndDate: undefined,
        }));

  const today = todayIsoDate();
  const stageRows: Array<typeof schema.featureStages.$inferInsert> = [];

  const requestedStageName =
    input.stageName || input.initialStage || input.initialStageName;
  const isFeatureCompleted = input.status === "completed";

  let activeIndex = isFeatureCompleted
    ? Math.max(0, stageTemplates.length - 1)
    : 0;
  if (requestedStageName) {
    const exactIdx = stageTemplates.findIndex(
      (s) => s.name.toLowerCase() === requestedStageName.toLowerCase()
    );
    const partialIdx =
      exactIdx >= 0
        ? exactIdx
        : stageTemplates.findIndex((s) =>
            s.name.toLowerCase().includes(requestedStageName.toLowerCase())
          );
    if (partialIdx >= 0) activeIndex = partialIdx;
  }

  for (let i = 0; i < stageTemplates.length; i++) {
    const st = stageTemplates[i];
    const stageId = `stg_${crypto.randomBytes(5).toString("hex")}`;
    const isCurrent = i === activeIndex;
    const isCompleted =
      i < activeIndex || (isCurrent && isFeatureCompleted);

    const plannedStart = st.plannedStartDate || addDaysIso(today, i * 3);
    const plannedEnd = st.plannedEndDate || addDaysIso(today, (i + 1) * 3);

    stageRows.push({
      id: stageId,
      featureId,
      name: st.name,
      sortOrder: i,
      status: isCompleted ? "completed" : isCurrent ? "in_progress" : "pending",
      owner:
        isCurrent && input.currentOwner
          ? input.currentOwner
          : st.defaultOwnerRole,
      plannedStartDate: plannedStart,
      plannedEndDate: plannedEnd,
      actualStartDate: isCompleted || isCurrent ? today : null,
      actualEndDate: isCompleted ? today : null,
      agentInstructions: st.agentInstructions,
      proactiveTrigger: st.proactiveTrigger,
      notes: isCurrent ? input.notes || "Initialized stage." : "",
    });
  }

  const currentStageId = stageRows[activeIndex]?.id ?? null;
  const defaultTargetDate =
    input.targetDate || addDaysIso(today, stageTemplates.length * 3);
  const defaultExpectedDate = input.expectedDate || defaultTargetDate;

  await db.insert(schema.features).values({
    id: featureId,
    projectId: project.id,
    slug,
    title: input.title,
    summary: input.summary ?? "",
    currentStageId,
    currentOwner:
      input.currentOwner ||
      stageRows[activeIndex]?.owner ||
      "Lead Architect",
    targetDate: defaultTargetDate,
    expectedDate: defaultExpectedDate,
    status: isFeatureCompleted ? "completed" : input.status || "active",
    priority: input.priority || "high",
  });

  for (const row of stageRows) {
    await db.insert(schema.featureStages).values(row);
  }

  await upsertFeatureLinks({
    featureId,
    projectId: project.id,
    defaultStageId: currentStageId,
    links: input.links,
    actorName: input.actorName || "Coding Agent",
  });

  await db.insert(schema.activityLogs).values({
    id: `act_${crypto.randomBytes(5).toString("hex")}`,
    projectId: project.id,
    featureId,
    actorType: input.actorType ?? "agent",
    actorName: input.actorName ?? "Coding Agent",
    actorUserId: input.actorUserId ?? null,
    grantId: input.grantId ?? null,
    action: "Created Feature Flowchart",
    details: `Created '${input.title}' at stage '${stageRows[activeIndex]?.name}' (Status: ${
      isFeatureCompleted ? "completed" : input.status || "active"
    }, Owner: ${input.currentOwner || "Architect"}, Target: ${defaultTargetDate})${
      input.notes ? ` — Note: "${input.notes}"` : ""
    }.`,
  });

  const enriched = await getFeatureByIdOrSlug(featureId);
  if (!enriched) throw new Error("Failed to load created feature");
  return enriched;
}

export function normalizeUrl(url: string): string {
  return (url || "").trim().replace(/\/+$/, "");
}

export function areUrlsEquivalent(urlA: string, urlB: string): boolean {
  const normA = normalizeUrl(urlA);
  const normB = normalizeUrl(urlB);
  if (normA === normB) return true;
  return normA.toLowerCase() === normB.toLowerCase();
}

function inferLinkType(url: string, label: string): string {
  const combined = `${url} ${label}`.toLowerCase();
  if (combined.includes("design.md") || combined.includes("rfc") || combined.includes("spec")) {
    return "design_doc";
  }
  if (combined.includes("github.com") || combined.includes("pull") || combined.includes("pr")) {
    return "github";
  }
  if (combined.includes("trello.com")) {
    return "trello";
  }
  if (
    combined.includes("staging") ||
    combined.includes("preview") ||
    combined.includes("vercel.app") ||
    combined.includes("demo")
  ) {
    return "preview_url";
  }
  return "other";
}

const MAX_HOSTED_DOC_BYTES = 512 * 1024; // 512 KB

function sanitizeDocFilename(raw: string | undefined, fallbackLabel: string): string {
  const base = (raw || "").trim() || `${slugify(fallbackLabel) || "document"}.md`;
  const clean = base.replace(/[/\\]+/g, "_").trim();
  return clean || "document.md";
}

export async function getFeatureDocumentById(
  docId: string
): Promise<FeatureDocumentRecord | null> {
  await ensureDatabaseReady();
  const [doc] = await db
    .select()
    .from(schema.featureDocuments)
    .where(eq(schema.featureDocuments.id, docId))
    .limit(1);

  if (!doc) return null;

  return {
    id: doc.id,
    featureId: doc.featureId,
    projectId: doc.projectId,
    filename: doc.filename,
    title: doc.title,
    content: doc.content,
    sizeBytes: doc.sizeBytes,
    createdBy: doc.createdBy,
    updatedBy: doc.updatedBy,
    createdAt:
      doc.createdAt instanceof Date
        ? doc.createdAt.toISOString()
        : String(doc.createdAt),
    updatedAt:
      doc.updatedAt instanceof Date
        ? doc.updatedAt.toISOString()
        : String(doc.updatedAt),
  };
}

async function upsertFeatureLinks(params: {
  featureId: string;
  projectId: string;
  defaultStageId: string | null;
  links?: FeatureLinkInput[];
  actorName: string;
  actionSummaryParts?: string[];
}): Promise<void> {
  const { featureId, projectId, defaultStageId, links, actorName, actionSummaryParts } = params;
  if (!links || links.length === 0) return;

  const existingLinks = await db
    .select()
    .from(schema.stageLinks)
    .where(eq(schema.stageLinks.featureId, featureId));

  const hasHosted = links.some((l) => l.content !== undefined);
  const existingDocs = hasHosted
    ? await db
        .select()
        .from(schema.featureDocuments)
        .where(eq(schema.featureDocuments.featureId, featureId))
    : [];

  const seenUrls = new Set<string>();
  const seenDocKeys = new Set<string>();

  for (const l of links) {
    if (l.content !== undefined) {
      if (typeof l.content !== "string" || !l.content.trim()) {
        throw new Error(
          `Hosted markdown link '${l.label || l.filename || "document"}' cannot have empty content.`
        );
      }
      const sizeBytes = Buffer.byteLength(l.content, "utf8");
      if (sizeBytes > MAX_HOSTED_DOC_BYTES) {
        throw new Error(
          `Hosted markdown link '${l.label || l.filename || "document"}' exceeds the 512 KB limit (${sizeBytes} bytes).`
        );
      }

      const filename = sanitizeDocFilename(l.filename, l.label || "document");
      const title = (l.label || filename).trim();
      const dedupKey = (l.filename ? filename : title).toLowerCase();
      if (seenDocKeys.has(dedupKey)) continue;
      seenDocKeys.add(dedupKey);

      const existingDoc = existingDocs.find((d) =>
        l.filename
          ? d.filename.toLowerCase() === filename.toLowerCase()
          : d.title.toLowerCase() === title.toLowerCase()
      );

      if (existingDoc) {
        await db
          .update(schema.featureDocuments)
          .set({
            filename,
            title,
            content: l.content,
            sizeBytes,
            updatedBy: actorName,
            updatedAt: new Date(),
          })
          .where(eq(schema.featureDocuments.id, existingDoc.id));

        const hostedUrl = `/docs/${existingDoc.id}`;
        const existingLink = existingLinks.find(
          (ex) => ex.documentId === existingDoc.id || areUrlsEquivalent(ex.url, hostedUrl)
        );

        if (existingLink) {
          await db
            .update(schema.stageLinks)
            .set({
              stageId: l.stageId || defaultStageId || existingLink.stageId,
              documentId: existingDoc.id,
              label: title,
              url: hostedUrl,
              linkType: l.linkType || existingLink.linkType || "design_doc",
              createdBy: actorName,
            })
            .where(eq(schema.stageLinks.id, existingLink.id));
        } else {
          await db.insert(schema.stageLinks).values({
            id: `lnk_${crypto.randomBytes(5).toString("hex")}`,
            featureId,
            stageId: l.stageId || defaultStageId,
            documentId: existingDoc.id,
            label: title,
            url: hostedUrl,
            linkType: l.linkType || "design_doc",
            createdBy: actorName,
          });
        }

        actionSummaryParts?.push(`Updated hosted doc '${title}'`);
      } else {
        const docId = `doc_${crypto.randomBytes(5).toString("hex")}`;
        const hostedUrl = `/docs/${docId}`;

        await db.insert(schema.featureDocuments).values({
          id: docId,
          featureId,
          projectId,
          filename,
          title,
          content: l.content,
          sizeBytes,
          createdBy: actorName,
          updatedBy: actorName,
        });

        await db.insert(schema.stageLinks).values({
          id: `lnk_${crypto.randomBytes(5).toString("hex")}`,
          featureId,
          stageId: l.stageId || defaultStageId,
          documentId: docId,
          label: title,
          url: hostedUrl,
          linkType: l.linkType || "design_doc",
          createdBy: actorName,
        });

        actionSummaryParts?.push(`Hosted doc '${title}'`);
      }
      continue;
    }

    if (!l.url || !l.url.trim()) continue;
    const cleanUrl = l.url.trim();
    const normKey = normalizeUrl(cleanUrl).toLowerCase();
    if (seenUrls.has(normKey)) continue;
    seenUrls.add(normKey);

    const existingMatch = existingLinks.find((ex) =>
      areUrlsEquivalent(ex.url, cleanUrl)
    );

    if (existingMatch) {
      await db
        .update(schema.stageLinks)
        .set({
          stageId: l.stageId || defaultStageId || existingMatch.stageId,
          label: l.label || existingMatch.label,
          linkType:
            l.linkType ||
            existingMatch.linkType ||
            inferLinkType(cleanUrl, l.label || existingMatch.label),
          createdBy: actorName || existingMatch.createdBy,
        })
        .where(eq(schema.stageLinks.id, existingMatch.id));
    } else {
      await db.insert(schema.stageLinks).values({
        id: `lnk_${crypto.randomBytes(5).toString("hex")}`,
        featureId,
        stageId: l.stageId || defaultStageId,
        label: l.label,
        url: cleanUrl,
        linkType: l.linkType || inferLinkType(cleanUrl, l.label),
        createdBy: actorName,
      });
      actionSummaryParts?.push(`Attached link '${l.label}'`);
    }
  }
}

export interface UpdateFeatureStatusInput {
  featureIdOrSlug: string;
  // Transition control
  action?: "advance" | "revert" | "previous" | "return" | "set_stage" | "complete_feature" | "reopen";
  stageId?: string;
  stageName?: string;
  // The 4 Core Questions updates
  currentOwner?: string;
  targetDate?: string;
  expectedDate?: string;
  // Optional metadata updates
  title?: string;
  summary?: string;
  priority?: string;
  status?: string;
  notes?: string;
  plannedStartDate?: string;
  plannedEndDate?: string;
  actualStartDate?: string;
  actualEndDate?: string;
  // Attach resource links (e.g. design.md, GitHub PR, staging URL, Trello, or inline markdown)
  links?: FeatureLinkInput[];
  actorName?: string;
  actorType?: "agent" | "human";
  actorUserId?: string | null;
  grantId?: string | null;
}

export async function updateFeatureStatus(
  input: UpdateFeatureStatusInput
): Promise<EnrichedFeature> {
  await ensureDatabaseReady();
  const feature = await getFeatureByIdOrSlug(input.featureIdOrSlug);
  if (!feature) {
    throw new Error(`Feature '${input.featureIdOrSlug}' not found.`);
  }

  const today = todayIsoDate();
  const stages = feature.stages;
  let targetStage = stages.find((s) => s.id === feature.currentStageId) || stages[0];

  const actionSummaryParts: string[] = [];

  if (input.action === "advance") {
    const currentIdx = stages.findIndex((s) => s.id === targetStage?.id);
    const nextIdx = Math.min(currentIdx + 1, stages.length - 1);
    targetStage = stages[nextIdx];
    actionSummaryParts.push(`Advanced to '${targetStage.name}'`);
  } else if (
    input.action === "revert" ||
    input.action === "previous" ||
    input.action === "return"
  ) {
    const currentIdx = stages.findIndex((s) => s.id === targetStage?.id);
    const prevIdx = Math.max(0, currentIdx - 1);
    targetStage = stages[prevIdx];
    actionSummaryParts.push(`Returned to previous stage '${targetStage.name}'`);
  } else if (input.stageId || input.stageName) {
    const matched = stages.find(
      (s) =>
        s.id === input.stageId ||
        (input.stageName &&
          s.name.toLowerCase() === input.stageName.toLowerCase()) ||
        (input.stageName &&
          s.name.toLowerCase().includes(input.stageName.toLowerCase()))
    );
    if (matched) {
      targetStage = matched;
      actionSummaryParts.push(`Moved to stage '${targetStage.name}'`);
    }
  } else if (input.action === "complete_feature" && stages.length > 0) {
    targetStage = stages[stages.length - 1];
    actionSummaryParts.push(`Completed feature at '${targetStage.name}'`);
  }

  const newStageIdx = stages.findIndex((s) => s.id === targetStage?.id);
  const isMarkingCompleted =
    input.action === "complete_feature" || input.status === "completed";

  // If transitioning stage or completing feature, update stage statuses & actual dates for Gantt
  if (
    input.action === "advance" ||
    input.action === "revert" ||
    input.action === "previous" ||
    input.action === "return" ||
    input.action === "set_stage" ||
    input.stageId ||
    input.stageName ||
    isMarkingCompleted
  ) {
    for (let i = 0; i < stages.length; i++) {
      const s = stages[i];
      if (i < newStageIdx || (input.action === "complete_feature" && i < stages.length - 1)) {
        await db
          .update(schema.featureStages)
          .set({
            status: "completed",
            actualStartDate: s.actualStartDate || today,
            actualEndDate: s.actualEndDate || today,
            updatedAt: new Date(),
          })
          .where(eq(schema.featureStages.id, s.id));
      } else if (i === newStageIdx) {
        await db
          .update(schema.featureStages)
          .set({
            status: isMarkingCompleted ? "completed" : "in_progress",
            owner: input.currentOwner || s.owner || feature.currentOwner,
            actualStartDate: input.actualStartDate || s.actualStartDate || today,
            actualEndDate: isMarkingCompleted
              ? input.actualEndDate || s.actualEndDate || today
              : null,
            plannedStartDate: input.plannedStartDate ?? s.plannedStartDate,
            plannedEndDate: input.plannedEndDate ?? s.plannedEndDate,
            notes: input.notes !== undefined ? input.notes : s.notes,
            updatedAt: new Date(),
          })
          .where(eq(schema.featureStages.id, s.id));
      } else {
        await db
          .update(schema.featureStages)
          .set({
            status: "pending",
            actualEndDate: null,
            updatedAt: new Date(),
          })
          .where(eq(schema.featureStages.id, s.id));
      }
    }
  } else if (targetStage && (input.notes !== undefined || input.plannedStartDate || input.plannedEndDate || input.actualStartDate || input.actualEndDate || input.currentOwner)) {
    await db
      .update(schema.featureStages)
      .set({
        notes: input.notes !== undefined ? input.notes : targetStage.notes,
        owner: input.currentOwner || targetStage.owner,
        plannedStartDate: input.plannedStartDate ?? targetStage.plannedStartDate,
        plannedEndDate: input.plannedEndDate ?? targetStage.plannedEndDate,
        actualStartDate: input.actualStartDate ?? targetStage.actualStartDate,
        actualEndDate: input.actualEndDate ?? targetStage.actualEndDate,
        updatedAt: new Date(),
      })
      .where(eq(schema.featureStages.id, targetStage.id));
  }

  const updatedOwner =
    input.currentOwner || targetStage?.owner || feature.currentOwner;
  const updatedTargetDate =
    input.targetDate !== undefined ? input.targetDate : feature.targetDate;
  const updatedExpectedDate =
    input.expectedDate !== undefined ? input.expectedDate : feature.expectedDate;
  const isReturning =
    input.action === "return" ||
    input.action === "revert" ||
    input.action === "previous";
  const isFinalStage =
    !isReturning &&
    (isMarkingCompleted ||
      (newStageIdx === stages.length - 1 &&
        targetStage?.name.toLowerCase().includes("production") &&
        input.status === "completed"));

  if (input.currentOwner && input.currentOwner !== feature.currentOwner) {
    actionSummaryParts.push(`Owner → ${input.currentOwner}`);
  }
  if (input.targetDate && input.targetDate !== feature.targetDate) {
    actionSummaryParts.push(`Target Date → ${input.targetDate}`);
  }
  if (input.expectedDate && input.expectedDate !== feature.expectedDate) {
    actionSummaryParts.push(`Expected Date → ${input.expectedDate}`);
  }
  if (isFinalStage && feature.status !== "completed") {
    actionSummaryParts.push(`Status → completed (100%)`);
  }

  await db
    .update(schema.features)
    .set({
      title: input.title ?? feature.title,
      summary: input.summary ?? feature.summary,
      priority: input.priority ?? feature.priority,
      currentStageId: targetStage?.id ?? feature.currentStageId,
      currentOwner: updatedOwner,
      targetDate: updatedTargetDate,
      expectedDate: updatedExpectedDate,
      status: isFinalStage ? "completed" : isReturning ? "active" : input.status ?? feature.status,
      updatedAt: new Date(),
    })
    .where(eq(schema.features.id, feature.id));

  await upsertFeatureLinks({
    featureId: feature.id,
    projectId: feature.projectId,
    defaultStageId: targetStage?.id || feature.currentStageId,
    links: input.links,
    actorName: input.actorName || "Coding Agent",
    actionSummaryParts,
  });

  if (input.notes) {
    actionSummaryParts.push(`Note: "${input.notes}"`);
  }

  await db.insert(schema.activityLogs).values({
    id: `act_${crypto.randomBytes(5).toString("hex")}`,
    projectId: feature.projectId,
    featureId: feature.id,
    actorType: input.actorType ?? "agent",
    actorName: input.actorName ?? "Coding Agent",
    actorUserId: input.actorUserId ?? null,
    grantId: input.grantId ?? null,
    action: actionSummaryParts[0] || "Updated Feature Status",
    details:
      actionSummaryParts.join(" | ") ||
      `Updated '${feature.title}' status and timeline.`,
  });

  const refreshed = await getFeatureByIdOrSlug(feature.id);
  if (!refreshed) throw new Error("Failed to reload updated feature");
  return refreshed;
}

export async function getOrCreateUser(input: {
  email: string;
  name?: string | null;
  username?: string | null;
  image?: string | null;
  provider?: string;
}): Promise<{
  id: string;
  email: string;
  name: string;
  username: string | null;
  image: string | null;
  provider: string;
}> {
  await ensureDatabaseReady();
  const normalizedEmail = input.email.trim().toLowerCase();

  const existing = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, normalizedEmail));

  let user: {
    id: string;
    email: string;
    name: string;
    username: string | null;
    image: string | null;
    provider: string;
  };

  if (existing.length > 0) {
    user = existing[0];
    const updates: Partial<typeof schema.users.$inferInsert> = {};
    if (input.name && input.name !== user.name) {
      updates.name = input.name;
      user.name = input.name;
    }
    if (input.image && input.image !== user.image) {
      updates.image = input.image;
      user.image = input.image;
    }
    if (input.username) {
      if (
        !user.username ||
        user.username === "petertrice" ||
        user.username === "creator" ||
        user.username === "demo"
      ) {
        const uniqueHandle = await generateUniqueUsername(input.username, user.id);
        updates.username = uniqueHandle;
        user.username = uniqueHandle;
      }
    }
    if (Object.keys(updates).length > 0) {
      await db
        .update(schema.users)
        .set(updates)
        .where(eq(schema.users.id, user.id));
    }
  } else {
    const id = `usr_${crypto.randomBytes(6).toString("hex")}`;
    const rawDesired = input.username || input.name || input.email.split("@")[0];
    const username = await generateUniqueUsername(rawDesired);
    user = {
      id,
      email: normalizedEmail,
      name: input.name?.trim() || "Software Architect",
      username,
      image: input.image ?? null,
      provider: input.provider || "oauth",
    };
    await db.insert(schema.users).values(user);
  }

  return user;
}

export async function getProjectPermission(
  projectIdOrSlug: string,
  userId: string
): Promise<{
  hasAccess: boolean;
  role: "owner" | "editor" | null;
  project: typeof schema.projects.$inferSelect | null;
}> {
  await ensureDatabaseReady();
  const project = await findProjectRow(projectIdOrSlug, userId);

  if (!project) {
    return { hasAccess: false, role: null, project: null };
  }

  if (project.ownerId === userId) {
    return { hasAccess: true, role: "owner", project };
  }

  const membership = await db
    .select()
    .from(schema.projectCollaborators)
    .where(
      and(
        eq(schema.projectCollaborators.projectId, project.id),
        eq(schema.projectCollaborators.userId, userId)
      )
    );

  if (membership.length > 0) {
    return { hasAccess: true, role: "editor", project };
  }

  return { hasAccess: false, role: null, project };
}

export async function getOrCreateProjectInvite(
  projectIdOrSlug: string,
  userId: string,
  expiresInDays = 7
): Promise<{ code: string }> {
  await ensureDatabaseReady();
  const perm = await getProjectPermission(projectIdOrSlug, userId);
  if (!perm.project || !perm.hasAccess) {
    throw new Error("Project not found or unauthorized.");
  }

  const now = new Date();
  const activeInvites = await db
    .select()
    .from(schema.projectInvites)
    .where(
      and(
        eq(schema.projectInvites.projectId, perm.project.id),
        eq(schema.projectInvites.isActive, true)
      )
    );

  const nonExpired = activeInvites.find(
    (inv) => !inv.expiresAt || new Date(inv.expiresAt) > now
  );

  if (nonExpired) {
    return { code: nonExpired.code };
  }

  const code = generateInviteCode();
  const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);
  await db.insert(schema.projectInvites).values({
    id: `inv_${crypto.randomBytes(5).toString("hex")}`,
    projectId: perm.project.id,
    code,
    createdBy: userId,
    isActive: true,
    usesCount: 0,
    expiresAt,
  });

  return { code };
}

export async function rotateProjectInvite(
  projectIdOrSlug: string,
  userId: string,
  expiresInDays = 7
): Promise<{ code: string }> {
  await ensureDatabaseReady();
  const perm = await getProjectPermission(projectIdOrSlug, userId);
  if (!perm.project || perm.role !== "owner") {
    throw new Error("Only the project owner can rotate the invite code.");
  }

  await db
    .update(schema.projectInvites)
    .set({ isActive: false })
    .where(eq(schema.projectInvites.projectId, perm.project.id));

  const code = generateInviteCode();
  const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);
  await db.insert(schema.projectInvites).values({
    id: `inv_${crypto.randomBytes(5).toString("hex")}`,
    projectId: perm.project.id,
    code,
    createdBy: userId,
    isActive: true,
    usesCount: 0,
    expiresAt,
  });

  await db.insert(schema.activityLogs).values({
    id: `act_${crypto.randomBytes(5).toString("hex")}`,
    projectId: perm.project.id,
    actorType: "human",
    actorName: "Project Owner",
    action: "Rotated Invite Code",
    details: `Generated new invite code ${code} (expires in ${expiresInDays} days).`,
  });

  return { code };
}

export async function deactivateProjectInvite(
  projectIdOrSlug: string,
  userId: string,
  inviteId?: string
): Promise<{ success: boolean }> {
  await ensureDatabaseReady();
  const perm = await getProjectPermission(projectIdOrSlug, userId);
  if (!perm.project || perm.role !== "owner") {
    throw new Error("Only the project owner can deactivate invite codes.");
  }

  const condition = inviteId
    ? and(
        eq(schema.projectInvites.projectId, perm.project.id),
        eq(schema.projectInvites.id, inviteId)
      )
    : eq(schema.projectInvites.projectId, perm.project.id);

  await db
    .update(schema.projectInvites)
    .set({ isActive: false })
    .where(condition);

  await db.insert(schema.activityLogs).values({
    id: `act_${crypto.randomBytes(5).toString("hex")}`,
    projectId: perm.project.id,
    actorType: "human",
    actorName: "Project Owner",
    action: "Deactivated Invite Code",
    details: inviteId
      ? `Deactivated invite code id ${inviteId}.`
      : "Deactivated all project invite codes.",
  });

  return { success: true };
}

export async function joinProjectWithCode(
  code: string,
  user: { id: string; name: string; email: string }
): Promise<EnrichedProject> {
  await ensureDatabaseReady();
  const cleanCode = code.trim().toUpperCase();

  const invites = await db
    .select()
    .from(schema.projectInvites)
    .where(
      and(
        eq(schema.projectInvites.code, cleanCode),
        eq(schema.projectInvites.isActive, true)
      )
    );

  if (invites.length === 0) {
    throw new Error("Invalid, expired, or revoked invite code.");
  }

  const invite = invites[0];
  if (invite.expiresAt && new Date(invite.expiresAt) < new Date()) {
    throw new Error("This invite code has expired.");
  }

  const project = (
    await db
      .select()
      .from(schema.projects)
      .where(eq(schema.projects.id, invite.projectId))
  )[0];

  if (!project) throw new Error("Project no longer exists.");

  // If user is owner, they already have access
  if (project.ownerId === user.id) {
    const enriched = await getProjectByIdOrSlug(project.id, user.id);
    if (!enriched) throw new Error("Failed to load project.");
    return enriched;
  }

  // Check if user is already a collaborator
  const existingMember = await db
    .select()
    .from(schema.projectCollaborators)
    .where(
      and(
        eq(schema.projectCollaborators.projectId, project.id),
        eq(schema.projectCollaborators.userId, user.id)
      )
    );

  if (existingMember.length === 0) {
    await db.insert(schema.projectCollaborators).values({
      id: `collab_${crypto.randomBytes(5).toString("hex")}`,
      projectId: project.id,
      userId: user.id,
      role: "editor",
      invitedBy: invite.createdBy,
    });

    await db
      .update(schema.projectInvites)
      .set({ usesCount: invite.usesCount + 1 })
      .where(eq(schema.projectInvites.id, invite.id));

    // Clear any pending access request for this user on this project
    await db
      .update(schema.projectAccessRequests)
      .set({ status: "approved", reviewedAt: new Date() })
      .where(
        and(
          eq(schema.projectAccessRequests.projectId, project.id),
          eq(schema.projectAccessRequests.userId, user.id),
          eq(schema.projectAccessRequests.status, "pending")
        )
      );

    await db.insert(schema.activityLogs).values({
      id: `act_${crypto.randomBytes(5).toString("hex")}`,
      projectId: project.id,
      actorType: "human",
      actorName: user.name || user.email,
      action: "Joined Project",
      details: `${user.name || user.email} joined as a collaborator via invite code ${cleanCode}.`,
    });
  }

  const enriched = await getProjectByIdOrSlug(project.id, user.id);
  if (!enriched) throw new Error("Failed to load joined project.");
  return enriched;
}

export async function requestProjectAccess(
  projectIdOrSlug: string,
  user: { id: string; name: string; email: string }
): Promise<{ status: "pending" | "already_member"; message: string }> {
  await ensureDatabaseReady();
  const perm = await getProjectPermission(projectIdOrSlug, user.id);
  if (!perm.project) {
    throw new Error("Project not found. Use its full name: owner/project.");
  }

  if (perm.hasAccess) {
    return {
      status: "already_member",
      message: "You already have collaborator access to this project.",
    };
  }

  const existing = await db
    .select()
    .from(schema.projectAccessRequests)
    .where(
      and(
        eq(schema.projectAccessRequests.projectId, perm.project.id),
        eq(schema.projectAccessRequests.userId, user.id),
        eq(schema.projectAccessRequests.status, "pending")
      )
    );

  if (existing.length > 0) {
    return {
      status: "pending",
      message: "Your request is already pending approval from the project owner.",
    };
  }

  await db.insert(schema.projectAccessRequests).values({
    id: `req_${crypto.randomBytes(5).toString("hex")}`,
    projectId: perm.project.id,
    userId: user.id,
    status: "pending",
  });

  await db.insert(schema.activityLogs).values({
    id: `act_${crypto.randomBytes(5).toString("hex")}`,
    projectId: perm.project.id,
    actorType: "human",
    actorName: user.name || user.email,
    action: "Requested Access",
    details: `${user.name || user.email} requested collaborator access.`,
  });

  return {
    status: "pending",
    message: "Access request submitted. The project owner can approve it in their dashboard.",
  };
}

export async function reviewProjectAccessRequest(
  requestId: string,
  action: "approved" | "rejected",
  reviewerUserId: string
): Promise<{ success: boolean; message: string }> {
  await ensureDatabaseReady();
  const requests = await db
    .select()
    .from(schema.projectAccessRequests)
    .where(eq(schema.projectAccessRequests.id, requestId));

  if (requests.length === 0) {
    throw new Error("Access request not found.");
  }

  const req = requests[0];
  const perm = await getProjectPermission(req.projectId, reviewerUserId);
  if (perm.role !== "owner") {
    throw new Error("Only the project owner can approve or reject access requests.");
  }

  await db
    .update(schema.projectAccessRequests)
    .set({
      status: action,
      reviewedBy: reviewerUserId,
      reviewedAt: new Date(),
    })
    .where(eq(schema.projectAccessRequests.id, requestId));

  if (action === "approved") {
    const existingMember = await db
      .select()
      .from(schema.projectCollaborators)
      .where(
        and(
          eq(schema.projectCollaborators.projectId, req.projectId),
          eq(schema.projectCollaborators.userId, req.userId)
        )
      );

    if (existingMember.length === 0) {
      await db.insert(schema.projectCollaborators).values({
        id: `collab_${crypto.randomBytes(5).toString("hex")}`,
        projectId: req.projectId,
        userId: req.userId,
        role: "editor",
        invitedBy: reviewerUserId,
      });
    }

    const targetUser = (
      await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, req.userId))
    )[0];

    await db.insert(schema.activityLogs).values({
      id: `act_${crypto.randomBytes(5).toString("hex")}`,
      projectId: req.projectId,
      actorType: "human",
      actorName: "Project Owner",
      action: "Approved Access Request",
      details: `Approved collaborator access for ${targetUser?.name || targetUser?.email || "collaborator"}.`,
    });
  }

  return {
    success: true,
    message: `Request ${action} successfully.`,
  };
}

export async function removeProjectCollaborator(
  projectIdOrSlug: string,
  targetUserId: string,
  requestingUserId: string
): Promise<{ success: boolean }> {
  await ensureDatabaseReady();
  const perm = await getProjectPermission(projectIdOrSlug, requestingUserId);
  if (perm.role !== "owner") {
    throw new Error("Only the project owner can remove collaborators.");
  }
  if (!perm.project) throw new Error("Project not found.");
  if (perm.project.ownerId === targetUserId) {
    throw new Error("The project owner cannot be removed.");
  }

  await db
    .delete(schema.projectCollaborators)
    .where(
      and(
        eq(schema.projectCollaborators.projectId, perm.project.id),
        eq(schema.projectCollaborators.userId, targetUserId)
      )
    );

  await db.insert(schema.activityLogs).values({
    id: `act_${crypto.randomBytes(5).toString("hex")}`,
    projectId: perm.project.id,
    actorType: "human",
    actorName: "Project Owner",
    action: "Removed Collaborator",
    details: `Removed collaborator from project.`,
  });

  return { success: true };
}

/**
 * Changes a project's name, short name (slug), or description. Renaming leaves
 * the slug alone, so links and agents keep working; changing it is deliberate.
 */
export async function updateProjectDetails(
  projectIdOrSlug: string,
  changes: { name?: string; slug?: string; description?: string },
  userId: string
): Promise<EnrichedProject> {
  await ensureDatabaseReady();
  const perm = await getProjectPermission(projectIdOrSlug, userId);
  if (!perm.project) throw new Error("Project not found.");
  if (perm.role !== "owner") {
    throw new Error("Only the project owner can rename the project.");
  }

  const others = (
    await db
      .select({ id: schema.projects.id, name: schema.projects.name, slug: schema.projects.slug })
      .from(schema.projects)
      .where(eq(schema.projects.ownerId, perm.project.ownerId))
  ).filter((p) => p.id !== perm.project!.id);
  const set: Partial<typeof schema.projects.$inferInsert> = {};
  const summary: string[] = [];

  if (changes.name !== undefined && changes.name.trim() !== perm.project.name) {
    const name = changes.name.trim();
    if (!name) throw new Error("Project name cannot be empty.");
    if (others.some((p) => p.name.trim().toLowerCase() === name.toLowerCase())) {
      throw new Error(`A project named '${name}' already exists in your workspace.`);
    }
    set.name = name;
    summary.push(`name '${name}'`);
  }
  if (changes.slug !== undefined && changes.slug.trim().toLowerCase() !== perm.project.slug) {
    const slug = shortSlug(changes.slug);
    if (!slug) throw new Error("The short name needs at least one letter or number.");
    if (others.some((p) => p.slug.toLowerCase() === slug)) {
      throw new Error(`You already have a project with the short name '${slug}'.`);
    }
    set.slug = slug;
    summary.push(`short name '${slug}'`);
  }
  if (changes.description !== undefined && changes.description.trim() !== perm.project.description) {
    set.description = changes.description.trim();
    summary.push("description");
  }

  if (summary.length > 0) {
    await db
      .update(schema.projects)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(schema.projects.id, perm.project.id));
    await db.insert(schema.activityLogs).values({
      id: `act_${crypto.randomBytes(5).toString("hex")}`,
      projectId: perm.project.id,
      actorType: "human",
      actorName: "Project Owner",
      action: "Updated Project",
      details: `Changed ${summary.join(", ")}.`,
    });
  }

  const updated = await getProjectByIdOrSlug(perm.project.id, userId);
  if (!updated) throw new Error("Failed to load updated project.");
  return updated;
}

export async function deleteProject(
  projectIdOrSlug: string,
  userId: string
): Promise<{ success: boolean; deletedSlug: string }> {
  await ensureDatabaseReady();
  const perm = await getProjectPermission(projectIdOrSlug, userId);
  if (perm.role !== "owner") {
    throw new Error("Only the project owner can delete this project.");
  }
  if (!perm.project) throw new Error("Project not found.");

  const slug = perm.project.slug;
  await db.delete(schema.projects).where(eq(schema.projects.id, perm.project.id));

  return { success: true, deletedSlug: slug };
}

