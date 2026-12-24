/**
 * MCP tools for personal lists (docs/plans/KEYZOR_PERSONAL_LISTS_SPEC.md §4).
 * Same permission checks as the feature tools; see tools.ts.
 */
import { getCallerAttribution } from "@/lib/api/auth-helper";
import { authorizeProjectAction, callerHasScope, grantCoversProject } from "@/lib/api/project-access";
import { ITEM_VIEWS, type ItemRepeat, type ItemView } from "@/lib/items/rules";
import { str, linksArg, ToolError, type Args, type ToolContext, type ToolDef } from "@/lib/mcp/tool-helpers";
import {
  addItem,
  completeItem,
  filterItems,
  getClock,
  getItem,
  getItems,
  getPersonalLists,
  updateItem,
  whatNow,
  withContext,
  type Clock,
  type ItemFields,
  type ItemInContext,
  type ItemRow,
} from "@/lib/services/item-service";

const KINDS = ["todo", "goal"] as const;
const PRIORITIES = ["low", "normal", "high"] as const;
const EFFORTS = ["quick", "hours", "day_plus"] as const;

// ─── Arguments ──────────────────────────────────────────────────────────────

function oneOf<T extends string>(args: Args, key: string, allowed: readonly T[]): T | undefined {
  const v = str(args, key);
  if (v === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(v)) throw new ToolError(`'${key}' must be one of: ${allowed.join(", ")}.`);
  return v as T;
}

/** Like str(), but tells "not sent" (undefined) from "clear it" (null or an empty string). */
function clearable(args: Args, key: string): string | null | undefined {
  if (args[key] === undefined) return undefined;
  return str(args, key) ?? null;
}

function repeatArg(args: Args): ItemRepeat | null | undefined {
  const v = args.repeat;
  if (v === undefined || v === null) return v;
  if (typeof v !== "object" || Array.isArray(v)) throw new ToolError("'repeat' must be an object like { every: 3, unit: 'month' }.");
  const r = v as Record<string, unknown>;
  // The service validates the values.
  return { every: r.every, unit: r.unit, from: r.from ?? "completion" } as ItemRepeat;
}

function itemFields(args: Args): ItemFields {
  const links = linksArg(args);
  return {
    // An empty string clears notes, so it can't go through str().
    notes: args.notes === "" || args.notes === null ? "" : str(args, "notes"),
    priority: oneOf(args, "priority", PRIORITIES),
    area: clearable(args, "area"),
    effort: args.effort === null || args.effort === "" ? null : oneOf(args, "effort", EFFORTS),
    surfaceOn: clearable(args, "surface_on"),
    dueOn: clearable(args, "due_on"),
    repeat: repeatArg(args),
    links: links?.map((l) => ({ label: l.label, url: l.url ?? "" })),
    goalId: clearable(args, "goal"),
  };
}

// ─── Access ─────────────────────────────────────────────────────────────────

type Scope = "features:read" | "features:write";

/** The list to use: the one named, or the only one this connection can reach. */
async function requireList(ctx: ToolContext, args: Args, scope: Scope): Promise<{ id: string; slug: string; name: string }> {
  const ref = str(args, "list");
  if (ref) {
    const result = await authorizeProjectAction(ctx.caller, ref, scope);
    if (!result.ok) throw new ToolError(result.error);
    if (result.project.type !== "personal") {
      throw new ToolError(`'${result.project.slug}' is a software project, not a personal list. Use list_features and the other feature tools.`);
    }
    return result.project;
  }

  const lists = await getPersonalLists(ctx.caller.userId);
  const reachable = lists.filter((l) => grantCoversProject(ctx.caller, l.id));
  if (reachable.length === 1) return reachable[0];
  if (reachable.length > 1) {
    throw new ToolError(`There are several personal lists. Pass 'list' as one of: ${reachable.map((l) => `${l.slug} (${l.id})`).join(", ")}.`);
  }
  if (lists.length > 0) {
    throw new ToolError(
      "The user has a personal list, but hasn't given this connection access to it. Ask them to open the list in KEYZOR, click Agents, and add this agent."
    );
  }
  throw new ToolError(
    callerHasScope(ctx.caller, "projects:create")
      ? "The user has no personal list yet. Offer to create one: create_project with type 'personal'."
      : "The user has no personal list yet. Ask them to create one in KEYZOR (New Project → Personal list), then add this agent under Agents."
  );
}

async function requireItem(ctx: ToolContext, args: Args, scope: Scope): Promise<ItemRow> {
  const id = str(args, "item", true);
  const item = await getItem(id);
  if (!item) throw new ToolError(`Item '${id}' not found. Use list_items with 'text' to find its id.`);
  const access = await authorizeProjectAction(ctx.caller, item.projectId, scope);
  // Same answer as a missing item, so ids can't be probed.
  if (!access.ok && access.status === 403 && !grantCoversProject(ctx.caller, item.projectId)) {
    throw new ToolError(`Item '${id}' not found. Use list_items with 'text' to find its id.`);
  }
  if (!access.ok) throw new ToolError(access.error);
  return item;
}

// ─── Output ─────────────────────────────────────────────────────────────────

/** Leaves out empty fields: agents read a lot of these. */
function toView({ item, view, goal, progress }: ItemInContext) {
  return {
    id: item.id,
    title: item.title,
    view,
    ...(item.kind === "goal" ? { kind: "goal" } : {}),
    ...(progress ? { steps_done: progress.done, steps_total: progress.total, next_step: progress.nextStep } : {}),
    ...(goal ? { goal: { id: goal.id, title: goal.title } } : {}),
    ...(item.status === "active" ? { started: true } : {}),
    ...(item.priority !== "normal" ? { priority: item.priority } : {}),
    ...(item.area ? { area: item.area } : {}),
    ...(item.effort ? { effort: item.effort } : {}),
    ...(item.surfaceOn ? { surface_on: item.surfaceOn } : {}),
    ...(item.dueOn ? { due_on: item.dueOn } : {}),
    ...(item.repeat ? { repeat: { every: item.repeat.every, unit: item.repeat.unit, from: item.repeat.from } } : {}),
    ...(item.notes ? { notes: item.notes } : {}),
    ...(item.links.length > 0 ? { links: item.links } : {}),
    ...(item.lastCompletedAt ? { last_completed_at: item.lastCompletedAt.toISOString(), completed_by: item.completedBy } : {}),
  };
}

async function viewItem(item: ItemRow, clock: Clock) {
  const all = await getItems(item.projectId);
  return toView(withContext(all, clock.today).find((c) => c.item.id === item.id)!);
}

function clockInfo(clock: Clock) {
  return {
    today: clock.today,
    timezone: clock.timezone,
    ...(clock.timezoneKnown ? {} : { timezone_note: "The user's timezone isn't known, so UTC was used. Pass 'timezone' if you know it." }),
  };
}

const clockFor = (ctx: ToolContext, args: Args) => getClock(ctx.caller.userId, str(args, "timezone"));

// ─── Schemas ────────────────────────────────────────────────────────────────

const LIST_PROP = { type: "string", description: "Personal list slug or id. Omit when the user has only one." };
const ITEM_PROP = { type: "string", description: "Item id (item_…). Find it with list_items." };
const TIMEZONE_PROP = {
  type: "string",
  description: "The user's IANA timezone, e.g. America/New_York, if you know it. Decides what 'today' is.",
};
const ITEM_FIELDS = {
  notes: { type: "string", description: "Markdown details." },
  priority: { type: "string", enum: PRIORITIES },
  area: { type: ["string", "null"], description: "Part of life, e.g. home, family, health. Reuse existing areas." },
  effort: { type: ["string", "null"], enum: [...EFFORTS, null], description: "quick is under 30 minutes." },
  surface_on: {
    type: ["string", "null"],
    description: "YYYY-MM-DD. Hide the item until this date, then bring it up. Move it later to snooze.",
  },
  due_on: { type: ["string", "null"], description: "YYYY-MM-DD. Only for real deadlines, such as a warranty ending." },
  repeat: {
    type: ["object", "null"],
    description: "Comes back after each completion.",
    properties: {
      every: { type: "integer", minimum: 1 },
      unit: { type: "string", enum: ["day", "week", "month", "year"] },
      from: {
        type: "string",
        enum: ["completion", "due"],
        description: "completion (default): count from when it was done. due: keep to the calendar, e.g. rent.",
      },
    },
    required: ["every", "unit"],
  },
  links: {
    type: "array",
    items: {
      type: "object",
      properties: { label: { type: "string" }, url: { type: "string" } },
      required: ["label", "url"],
    },
  },
  goal: { type: ["string", "null"], description: "Id of the goal this is a step of." },
};

// ─── Tools ──────────────────────────────────────────────────────────────────

export const ITEM_TOOLS: ToolDef[] = [
  {
    name: "what_now",
    title: "What should I work on?",
    description:
      "Answers 'what should I work on today?' from the user's personal list: what needs attention, what's in progress, a few backlog ideas, and what's coming up. Works from any folder.",
    scope: "features:read",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        list: LIST_PROP,
        area: { type: "string", description: "Only this area, e.g. home." },
        max_effort: { type: "string", enum: EFFORTS, description: "Limits backlog ideas when time is short." },
        timezone: TIMEZONE_PROP,
      },
    },
    handler: async (args, ctx) => {
      const list = await requireList(ctx, args, "features:read");
      const clock = await clockFor(ctx, args);
      const result = whatNow(await getItems(list.id), clock, {
        area: str(args, "area"),
        maxEffort: oneOf(args, "max_effort", EFFORTS),
      });
      return {
        list: list.name,
        ...clockInfo(clock),
        needs_attention: result.needsAttention.map((c) => ({
          ...toView(c),
          ...(c.item.dueOn && c.item.dueOn < clock.today ? { overdue: true } : {}),
        })),
        in_progress: result.inProgress.map((c) => ({ ...toView(c), ...(c.stale ? { stale: true } : {}) })),
        backlog_picks: result.backlogPicks.map(toView),
        coming_up: result.comingUp.map(toView),
        ...(result.hiddenAttentionCount > 0 ? { needs_attention_in_other_areas: result.hiddenAttentionCount } : {}),
        guidance:
          "Suggest one to three things and say why, weighing deadlines, how much time the user has, and what's stale. Don't read out the whole list.",
      };
    },
  },
  {
    name: "add_items",
    title: "Add to personal list",
    description:
      "Adds to-dos, reminders, or long-term goals to the user's personal list. A reminder is a to-do with surface_on set. Work out real dates yourself. If an open item has the same title, it's returned instead of adding another.",
    scope: "features:write",
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: {
        list: LIST_PROP,
        timezone: TIMEZONE_PROP,
        items: {
          type: "array",
          minItems: 1,
          maxItems: 50,
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              kind: { type: "string", enum: KINDS, description: "goal: a long-running project that can have steps." },
              status: { type: "string", enum: ["open", "active"], description: "active if they're already working on it." },
              ...ITEM_FIELDS,
            },
            required: ["title"],
          },
        },
      },
      required: ["items"],
    },
    handler: async (args, ctx) => {
      const list = await requireList(ctx, args, "features:write");
      const clock = await clockFor(ctx, args);
      if (!Array.isArray(args.items) || args.items.length === 0) throw new ToolError("'items' must be a non-empty array.");
      if (args.items.length > 50) throw new ToolError("At most 50 items at a time.");
      const actor = getCallerAttribution(ctx.caller);

      const results = [];
      for (const raw of args.items as unknown[]) {
        // One bad item shouldn't hide which others were saved.
        const title = (raw as Args | null)?.title;
        try {
          if (!raw || typeof raw !== "object") throw new ToolError("Each item must be an object with a title.");
          const item = raw as Args;
          const added = await addItem(
            list.id,
            {
              ...itemFields(item),
              title: str(item, "title", true),
              kind: oneOf(item, "kind", KINDS),
              status: oneOf(item, "status", ["open", "active"] as const),
            },
            actor
          );
          results.push({
            result: added.alreadyExisted ? "already_on_list" : "added",
            item: await viewItem(added.item, clock),
            ...(added.alreadyExisted ? { note: "Nothing was changed. Use update_item to change its dates or details." } : {}),
            ...(added.possibleDuplicates.length > 0
              ? { possible_duplicates: added.possibleDuplicates.map((d) => ({ id: d.id, title: d.title })) }
              : {}),
          });
        } catch (e) {
          results.push({ result: "error", title, error: (e as Error).message });
        }
      }
      if (results.every((r) => r.result === "error")) {
        throw new ToolError(results.map((r) => ("error" in r ? `${r.title ?? "(no title)"}: ${r.error}` : "")).join("\n"));
      }
      return { list: list.name, ...clockInfo(clock), results };
    },
  },
  {
    name: "list_items",
    title: "Browse personal list",
    description:
      "Searches or browses the user's personal list. Without filters, returns everything still to do. Searching by text or goal also finds finished items.",
    scope: "features:read",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        list: LIST_PROP,
        view: { type: "string", enum: ITEM_VIEWS, description: "later: hidden until a future date." },
        area: { type: "string" },
        text: { type: "string", description: "Words to find in titles and notes." },
        goal: { type: "string", description: "Goal id: returns its steps." },
        timezone: TIMEZONE_PROP,
      },
    },
    handler: async (args, ctx) => {
      const list = await requireList(ctx, args, "features:read");
      const clock = await clockFor(ctx, args);
      const found = filterItems(withContext(await getItems(list.id), clock.today), {
        view: oneOf<ItemView>(args, "view", ITEM_VIEWS),
        area: str(args, "area"),
        text: str(args, "text"),
        goalId: str(args, "goal"),
      });
      return {
        list: list.name,
        ...clockInfo(clock),
        total: found.length,
        items: found.slice(0, 200).map(toView),
        ...(found.length > 200 ? { note: "Only the first 200 are shown. Narrow it with area or text." } : {}),
      };
    },
  },
  {
    name: "update_item",
    title: "Update personal list item",
    description:
      "Changes an item: edit it, start it (status active), snooze it (move surface_on), drop it (status dropped), or put it back (status open). Only the fields you send change; null clears one. To finish an item, use complete_item.",
    scope: "features:write",
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: {
        item: ITEM_PROP,
        title: { type: "string" },
        kind: { type: "string", enum: KINDS },
        status: { type: "string", enum: ["open", "active", "dropped"] },
        add_note: { type: "string", description: "Adds a dated line to the notes. Prefer this to replacing notes." },
        ...ITEM_FIELDS,
        timezone: TIMEZONE_PROP,
      },
      required: ["item"],
    },
    handler: async (args, ctx) => {
      const item = await requireItem(ctx, args, "features:write");
      if (args.status === "done") throw new ToolError("Use complete_item to finish an item.");
      const clock = await clockFor(ctx, args);
      const updated = await updateItem(
        item,
        {
          ...itemFields(args),
          title: str(args, "title"),
          kind: oneOf(args, "kind", KINDS),
          status: oneOf(args, "status", ["open", "active", "dropped"] as const),
          addNote: str(args, "add_note"),
        },
        getCallerAttribution(ctx.caller),
        clock
      );
      return { item: await viewItem(updated, clock), ...clockInfo(clock) };
    },
  },
  {
    name: "complete_item",
    title: "Complete personal list item",
    description: "Marks an item done. A repeating item moves to its next date instead. Safe to call twice.",
    scope: "features:write",
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: { item: ITEM_PROP, timezone: TIMEZONE_PROP },
      required: ["item"],
    },
    handler: async (args, ctx) => {
      const item = await requireItem(ctx, args, "features:write");
      const clock = await clockFor(ctx, args);
      const { item: updated, outcome, openSteps } = await completeItem(item.id, getCallerAttribution(ctx.caller), clock);
      return {
        result: outcome,
        item: await viewItem(updated, clock),
        ...clockInfo(clock),
        ...(outcome === "already_done"
          ? { note: `Already completed by ${updated.completedBy ?? "someone"}. Nothing was changed.` }
          : {}),
        ...(openSteps.length > 0
          ? {
              open_steps: openSteps.map((s) => ({ id: s.id, title: s.title })),
              note: "This goal still had open steps. Ask the user whether to complete or drop them.",
            }
          : {}),
      };
    },
  },
];
