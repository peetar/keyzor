/**
 * KEYZOR MCP tools (spec §8.3). Thin layer over lifecycle-service, sharing the
 * same permission checks as the REST API (authorizeProjectAction).
 */
import {
  createFeatureWithFlow,
  createProject,
  findFeatureForUser,
  getFeatureDocumentById,
  getProjectByIdOrSlug,
  listProjects,
  updateFeatureStatus,
  type EnrichedFeature,
} from "@/lib/services/lifecycle-service";
import { buildFeatureGuidance } from "@/lib/api/instructional-envelope";
import { getCallerAttribution, type ResolvedCaller } from "@/lib/api/auth-helper";
import {
  addProjectToCallerGrant,
  authorizeProjectAction,
  callerHasScope,
  grantCoversProject,
  toAgentProjectView,
} from "@/lib/api/project-access";
import type { AgentScope } from "@/lib/oauth/config";
import { KPP_TOOLS } from "@/lib/mcp/kpp-tools";
import { linksArg, str, ToolError, type Args, type ToolContext, type ToolDef } from "@/lib/mcp/tool-helpers";
import { getItems } from "@/lib/services/item-service";

export { ToolError };

async function requireProject(ctx: ToolContext, projectRef: string, scope: AgentScope) {
  const result = await authorizeProjectAction(ctx.caller, projectRef, scope);
  if (!result.ok) throw new ToolError(result.error);
  return result.project;
}

/** requireProject for the feature tools, which don't work on KPPs. */
async function requireSoftwareProject(ctx: ToolContext, projectRef: string, scope: AgentScope) {
  const project = await requireProject(ctx, projectRef, scope);
  if (project.type === "kpp") {
    throw new ToolError(
      `'${project.slug}' is a KPP (personal project), which holds items, not features. Use kpp_what_now, kpp_list, kpp_get, kpp_add, kpp_update, or kpp_complete.`
    );
  }
  return project;
}

/** Finds a feature by id, or by slug within a project, then checks access to its project. */
async function requireFeature(ctx: ToolContext, args: Args, scope: AgentScope): Promise<EnrichedFeature> {
  const featureRef = str(args, "feature", true);
  const projectRef = str(args, "project");
  let projectId: string | undefined;
  if (projectRef) projectId = (await requireSoftwareProject(ctx, projectRef, scope)).id;
  const feature = await findFeatureForUser(featureRef, ctx.caller.userId, projectId);
  if (!feature || (projectId && feature.projectId !== projectId)) {
    throw new ToolError(
      `Feature '${featureRef}' not found${projectRef ? ` in project '${projectRef}'` : ""}. Use list_features to find its id.`
    );
  }
  if (!projectId) await requireProject(ctx, feature.projectId, scope);
  return feature;
}

/** agent_guidance without the REST call examples (MCP agents use tools instead). */
function guidanceFor(feature: EnrichedFeature, ctx: ToolContext, headline: string) {
  const { next_recommended_api_calls: _rest, ...guidance } = buildFeatureGuidance(feature, ctx.baseUrl, headline);
  return guidance;
}

function featureSummary(f: EnrichedFeature) {
  return {
    id: f.id,
    slug: f.slug,
    title: f.title,
    status: f.status,
    priority: f.priority,
    where_stage: f.fourQuestions.where.stageName,
    percent_complete: f.fourQuestions.where.percentComplete,
    who_owner: f.fourQuestions.who,
    when_want_done: f.fourQuestions.whenWantDone,
    when_expect_done: f.fourQuestions.whenExpectDone,
    schedule_health: f.fourQuestions.scheduleHealth,
  };
}

function featureFields(args: Args) {
  return {
    title: str(args, "title"),
    summary: str(args, "summary"),
    currentOwner: str(args, "currentOwner"),
    targetDate: str(args, "targetDate"),
    expectedDate: str(args, "expectedDate"),
    priority: str(args, "priority"),
    stageName: str(args, "stageName"),
    status: str(args, "status"),
    notes: str(args, "notes"),
    links: linksArg(args),
  };
}

// ─── Schemas ────────────────────────────────────────────────────────────────

const PROJECT_PROP = {
  type: "string",
  description: "Project as owner/project (e.g. alice/webapp), or its id. Use list_projects and match it to the current repository.",
};
const FEATURE_PROP = { type: "string", description: "Feature id (feat_…), owner/project/feature, or slug." };
const LINK_SCHEMA = {
  type: "object",
  properties: {
    label: { type: "string" },
    url: { type: "string", description: "External URL (PR, design doc, staging URL)." },
    linkType: { type: "string", description: "e.g. design_doc, pr, staging, prototype, other" },
    content: { type: "string", description: "Markdown to host on KEYZOR instead of a url." },
    filename: { type: "string", description: "Filename for hosted Markdown, e.g. design.md" },
  },
  required: ["label"],
};
const FEATURE_FIELDS = {
  summary: { type: "string" },
  currentOwner: { type: "string", description: "Who is working on it (Q2)." },
  targetDate: { type: "string", description: "When we want it done (Q3): YYYY-MM-DD or fuzzy like 'Q1 2027'." },
  expectedDate: { type: "string", description: "When we expect it done (Q4)." },
  priority: { type: "string", enum: ["low", "medium", "high", "critical"] },
  stageName: { type: "string", description: "Stage to place the feature in, by name." },
  status: { type: "string", description: "e.g. active, blocked, completed" },
  notes: { type: "string", description: "Short note recorded in the activity log." },
  links: { type: "array", items: LINK_SCHEMA },
};
const NEW_FEATURE_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    ...FEATURE_FIELDS,
    customStages: {
      type: "array",
      description: "Optional custom lifecycle. Omit to use the project's default stages.",
      items: {
        type: "object",
        properties: { name: { type: "string" }, owner: { type: "string" } },
        required: ["name"],
      },
    },
  },
  required: ["title"],
};

// ─── Tools ──────────────────────────────────────────────────────────────────

export const TOOLS: ToolDef[] = [
  {
    name: "whoami",
    title: "Who am I connected as",
    description: "Shows which KEYZOR user this connection acts as, its permissions, and which projects it may access.",
    scope: null,
    readOnly: true,
    inputSchema: { type: "object", properties: {} },
    handler: async (_args, { caller }) => ({
      user: caller.name,
      email: caller.email,
      connection: caller.grant?.label,
      permissions: caller.grant?.scopes ?? [],
      projects: caller.grant?.allProjects ? "all" : caller.grant?.projectIds ?? [],
    }),
  },
  {
    name: "list_projects",
    title: "List projects",
    description: "Lists the KEYZOR projects this connection can access, with a summary of each feature. Match the current repository to a software project before updating its features. Projects of type kpp are the user's personal projects (to-dos, reminders, goals): use kpp_what_now or kpp_list to see what's on them.",
    scope: "projects:read",
    readOnly: true,
    inputSchema: { type: "object", properties: {} },
    handler: async (_args, { caller }) => {
      const projects = (await listProjects(caller.userId)).filter((p) => grantCoversProject(caller, p.id));
      return {
        projects: projects.map((p) => ({
          id: p.id,
          slug: p.slug,
          ref: p.ref,
          name: p.name,
          type: p.type,
          description: p.description,
          role: p.userRole,
          ...(p.type === "kpp" ? {} : { features: p.features.map(featureSummary) }),
        })),
        hint:
          projects.length === 0
            ? "No projects are shared with this connection. Ask the user to add one in KEYZOR (Agents button), or create one with create_project if permitted."
            : "For software work, pick the project matching the current repository (folder name, package.json name, or git remote). If unsure, ask the user.",
      };
    },
  },
  {
    name: "get_project",
    title: "Get project",
    description: "Returns one project with its stages, features, and recent activity.",
    scope: "projects:read",
    readOnly: true,
    inputSchema: { type: "object", properties: { project: PROJECT_PROP }, required: ["project"] },
    handler: async (args, ctx) => {
      const p = await requireProject(ctx, str(args, "project", true), "projects:read");
      const project = await getProjectByIdOrSlug(p.id, ctx.caller.userId);
      if (!project) throw new ToolError("Project not found.");
      if (project.type === "kpp") {
        const { features: _features, defaultStages: _stages, ...list } = project;
        const items = await getItems(p.id);
        return {
          project: toAgentProjectView({ ...list, open_items: items.filter((i) => i.status === "open" || i.status === "active").length }),
          hint: "This is a KPP. Use kpp_what_now or kpp_list to see what's on it.",
        };
      }
      return { project: toAgentProjectView({ ...project, features: project.features.map(featureSummary) }) };
    },
  },
  {
    name: "list_features",
    title: "List features",
    description: "Lists features in a project with the 4 Core Questions for each (where, who, when wanted, when expected).",
    scope: "features:read",
    readOnly: true,
    inputSchema: { type: "object", properties: { project: PROJECT_PROP }, required: ["project"] },
    handler: async (args, ctx) => {
      const p = await requireSoftwareProject(ctx, str(args, "project", true), "features:read");
      const project = await getProjectByIdOrSlug(p.id, ctx.caller.userId);
      return { project: { id: p.id, slug: p.slug, name: p.name }, features: (project?.features ?? []).map(featureSummary) };
    },
  },
  {
    name: "get_feature",
    title: "Get feature",
    description: "Returns one feature with its stages, links, and guidance for the current stage.",
    scope: "features:read",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: { feature: FEATURE_PROP, project: { ...PROJECT_PROP, description: "Needed when passing a slug." } },
      required: ["feature"],
    },
    handler: async (args, ctx) => {
      const feature = await requireFeature(ctx, args, "features:read");
      return {
        feature,
        agent_guidance: guidanceFor(feature, ctx, `Loaded '${feature.title}' — currently in '${feature.fourQuestions.where.stageName}'.`),
      };
    },
  },
  {
    name: "create_feature",
    title: "Create feature flowchart",
    description: "Creates a feature flowchart in a project. Use when the user starts scoping a new feature, mini-project, or bugfix.",
    scope: "features:write",
    readOnly: false,
    inputSchema: {
      ...NEW_FEATURE_SCHEMA,
      properties: { project: PROJECT_PROP, ...NEW_FEATURE_SCHEMA.properties },
      required: ["project", "title"],
    },
    handler: async (args, ctx) => {
      const p = await requireSoftwareProject(ctx, str(args, "project", true), "features:write");
      const created = await createFeatureWithFlow({
        projectIdOrSlug: p.id,
        ...featureFields(args),
        title: str(args, "title", true),
        customStages: Array.isArray(args.customStages) ? (args.customStages as never) : undefined,
        ...getCallerAttribution(ctx.caller),
      });
      return {
        feature: featureSummary(created),
        agent_guidance: guidanceFor(created, ctx, `Created '${created.title}' at stage '${created.fourQuestions.where.stageName}'.`),
      };
    },
  },
  {
    name: "create_features_batch",
    title: "Create several features",
    description: "Creates several feature flowcharts in one project at once.",
    scope: "features:write",
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: { project: PROJECT_PROP, features: { type: "array", items: NEW_FEATURE_SCHEMA, minItems: 1, maxItems: 50 } },
      required: ["project", "features"],
    },
    handler: async (args, ctx) => {
      const p = await requireSoftwareProject(ctx, str(args, "project", true), "features:write");
      if (!Array.isArray(args.features) || args.features.length === 0) throw new ToolError("'features' must be a non-empty array.");
      if (args.features.length > 50) throw new ToolError("At most 50 features per batch.");
      const created = [];
      for (const raw of args.features as Args[]) {
        const f = await createFeatureWithFlow({
          projectIdOrSlug: p.id,
          ...featureFields(raw),
          title: str(raw, "title", true),
          customStages: Array.isArray(raw.customStages) ? (raw.customStages as never) : undefined,
          ...getCallerAttribution(ctx.caller),
        });
        created.push(featureSummary(f));
      }
      return { created };
    },
  },
  {
    name: "update_feature",
    title: "Update feature",
    description:
      "Updates a feature: move stages (action 'advance' / 'return', or stageName), change owner or dates, status, priority, notes, and attach links. Use at milestones: design doc done, PR opened, prototype demoed, deployed.",
    scope: "features:write",
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: {
        feature: FEATURE_PROP,
        project: { ...PROJECT_PROP, description: "Needed when passing a slug." },
        action: { type: "string", enum: ["advance", "return", "set_stage", "complete_feature", "reopen"] },
        title: { type: "string" },
        ...FEATURE_FIELDS,
      },
      required: ["feature"],
    },
    handler: async (args, ctx) => {
      const feature = await requireFeature(ctx, args, "features:write");
      const action = str(args, "action") as
        | "advance"
        | "return"
        | "set_stage"
        | "complete_feature"
        | "reopen"
        | undefined;
      const updated = await updateFeatureStatus({
        featureIdOrSlug: feature.id,
        action,
        ...featureFields(args),
        ...getCallerAttribution(ctx.caller),
      });
      return {
        feature: featureSummary(updated),
        agent_guidance: guidanceFor(
          updated,
          ctx,
          `Updated '${updated.title}' → stage '${updated.fourQuestions.where.stageName}', owner '${updated.fourQuestions.who}'.`
        ),
      };
    },
  },
  {
    name: "attach_link",
    title: "Attach link",
    description: "Attaches a link (design doc, PR, staging URL, Trello card) to a feature's current stage.",
    scope: "features:write",
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: {
        feature: FEATURE_PROP,
        project: { ...PROJECT_PROP, description: "Needed when passing a slug." },
        label: { type: "string" },
        url: { type: "string" },
        linkType: { type: "string" },
      },
      required: ["feature", "label", "url"],
    },
    handler: async (args, ctx) => {
      const feature = await requireFeature(ctx, args, "features:write");
      const updated = await updateFeatureStatus({
        featureIdOrSlug: feature.id,
        links: [{ label: str(args, "label", true), url: str(args, "url", true), linkType: str(args, "linkType") }],
        ...getCallerAttribution(ctx.caller),
      });
      return { feature: featureSummary(updated), links: updated.links };
    },
  },
  {
    name: "upload_doc",
    title: "Upload Markdown doc",
    description: "Hosts a Markdown document (design.md, plan.md, spec) on KEYZOR and attaches it to a feature. Re-uploading the same filename replaces it.",
    scope: "docs:write",
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: {
        feature: FEATURE_PROP,
        project: { ...PROJECT_PROP, description: "Needed when passing a slug." },
        filename: { type: "string", description: "e.g. design.md" },
        content: { type: "string", description: "Markdown content (max 512 KB)." },
        label: { type: "string" },
      },
      required: ["feature", "filename", "content"],
    },
    handler: async (args, ctx) => {
      const feature = await requireFeature(ctx, args, "docs:write");
      const filename = str(args, "filename", true);
      const updated = await updateFeatureStatus({
        featureIdOrSlug: feature.id,
        links: [
          {
            label: str(args, "label") || filename,
            filename,
            content: str(args, "content", true),
            linkType: "design_doc",
          },
        ],
        ...getCallerAttribution(ctx.caller),
      });
      const hosted = updated.links.filter((l) => l.isHosted);
      return { feature: featureSummary(updated), hosted_docs: hosted };
    },
  },
  {
    name: "get_doc",
    title: "Get hosted doc",
    description: "Reads a Markdown document hosted on KEYZOR, by document id.",
    scope: "docs:read",
    readOnly: true,
    inputSchema: { type: "object", properties: { doc_id: { type: "string" } }, required: ["doc_id"] },
    handler: async (args, ctx) => {
      const doc = await getFeatureDocumentById(str(args, "doc_id", true));
      if (!doc) throw new ToolError("Document not found.");
      await requireProject(ctx, doc.projectId, "docs:read");
      return { document: doc };
    },
  },
  {
    name: "create_project",
    title: "Create project",
    description: "Creates a new KEYZOR project, or a KPP (personal project) with type 'kpp'. It's added to this connection automatically. Only use when the user agrees and nothing suitable exists.",
    scope: "projects:create",
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        description: { type: "string", description: "For a KPP, say what it's for: agents use this to pick the right one." },
        slug: { type: "string", description: "Short name for links, e.g. errands. Made from the name if omitted." },
        type: {
          type: "string",
          enum: ["software", "kpp"],
          description: "software (default): feature flowcharts for a codebase. kpp: a personal project for to-dos, reminders, and goals.",
        },
      },
      required: ["name"],
    },
    handler: async (args, ctx) => {
      const project = await createProject({
        name: str(args, "name", true),
        description: str(args, "description"),
        slug: str(args, "slug"),
        type: str(args, "type") as "software" | "kpp" | undefined,
        ownerId: ctx.caller.userId,
        ...getCallerAttribution(ctx.caller),
      });
      await addProjectToCallerGrant(ctx.caller, project.id);
      return { project: { id: project.id, slug: project.slug, ref: project.ref, name: project.name, type: project.type } };
    },
  },
  ...KPP_TOOLS,
];

const TOOLS_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

export function listToolsForCaller(caller: ResolvedCaller) {
  // Tools whose scope the grant lacks are hidden, so agents don't try them.
  return TOOLS.filter((t) => !t.scope || callerHasScope(caller, t.scope)).map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.inputSchema,
    annotations: { title: t.title, readOnlyHint: t.readOnly, destructiveHint: false, openWorldHint: false },
  }));
}

export async function callTool(name: string, args: Args, ctx: ToolContext) {
  const tool = TOOLS_BY_NAME.get(name);
  if (!tool) throw new ToolError(`Unknown tool '${name}'.`);
  if (tool.scope && !callerHasScope(ctx.caller, tool.scope)) {
    throw new ToolError(
      `This connection lacks the '${tool.scope}' permission. Ask the user to grant it in KEYZOR → Account → Connected agents.`
    );
  }
  return tool.handler(args, ctx);
}
