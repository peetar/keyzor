/**
 * MCP tools for KPPs, Keyzor personal projects (docs/plans/KEYZOR_KPP_SPEC.md §5).
 * Same permission checks as the feature tools; see tools.ts.
 */
import { getCallerAttribution } from "@/lib/api/auth-helper";
import { authorizeProjectAction, callerHasScope, grantCoversProject } from "@/lib/api/project-access";
import { itemChangesFrom, KINDS, minutesArg, newItemFrom, oneOf, PRIORITIES } from "@/lib/items/args";
import { isRealDate, ITEM_VIEWS, notesPreview, type ItemView } from "@/lib/items/rules";
import { str, ToolError, type Args, type ToolContext, type ToolDef } from "@/lib/mcp/tool-helpers";
import {
  addItem,
  completeItem,
  filterItems,
  fitsIn,
  getClock,
  getItem,
  getItems,
  getKpps,
  updateItem,
  whatNow,
  withContext,
  type Clock,
  type ItemInContext,
  type ItemRow,
  type KppInfo,
} from "@/lib/services/item-service";

// ─── Access ─────────────────────────────────────────────────────────────────

type Scope = "features:read" | "features:write";

function describeKpps(kpps: KppInfo[]): string {
  return kpps.map((k) => `${k.ref} (${k.purpose || k.name})`).join("; ");
}

/** The KPPs a call covers: the one named, or every one this connection can reach. */
async function requireKpps(ctx: ToolContext, args: Args, scope: Scope): Promise<KppInfo[]> {
  const all = await getKpps(ctx.caller.userId);
  const ref = str(args, "kpp");
  if (ref) {
    const result = await authorizeProjectAction(ctx.caller, ref, scope);
    if (!result.ok) throw new ToolError(result.error);
    if (result.project.type !== "kpp") {
      throw new ToolError(`'${ref}' is a software project, not a KPP. Use list_features and the other feature tools.`);
    }
    return all.filter((k) => k.id === result.project.id);
  }

  const reachable = all.filter((k) => grantCoversProject(ctx.caller, k.id));
  if (reachable.length > 0) return reachable;
  if (all.length > 0) {
    throw new ToolError(
      "The user has a KPP, but hasn't given this connection access to it. Ask them to open it in KEYZOR, click Agents, and add this agent."
    );
  }
  throw new ToolError(
    callerHasScope(ctx.caller, "projects:create")
      ? "The user has no KPP yet. Offer to create one with create_project, type 'kpp', and a description of what it's for."
      : "The user has no KPP yet. Ask them to create one in KEYZOR (New Project → Personal project), then add this agent under Agents."
  );
}

/** One KPP to add to. With several, the agent has to choose by purpose. */
async function requireOneKpp(ctx: ToolContext, args: Args): Promise<KppInfo> {
  const kpps = await requireKpps(ctx, args, "features:write");
  if (kpps.length === 1) return kpps[0];
  throw new ToolError(
    `The user has several KPPs. Pick the one whose purpose fits and pass it as 'kpp': ${describeKpps(kpps)}. If none clearly fits, ask the user.`
  );
}

/** Items across KPPs, and a label for each item when there's more than one. */
async function loadItems(kpps: KppInfo[]) {
  const items = (await Promise.all(kpps.map((k) => getItems(k.id)))).flat();
  const refs = new Map(kpps.map((k) => [k.id, k.ref]));
  const view = (c: ItemInContext) => ({ ...toView(c), ...(kpps.length > 1 ? { kpp: refs.get(c.item.projectId) } : {}) });
  return { items, view };
}

async function requireItem(ctx: ToolContext, args: Args, scope: Scope): Promise<ItemRow> {
  const id = str(args, "item", true);
  const item = await getItem(id);
  if (!item) throw new ToolError(`Item '${id}' not found. Use kpp_list with 'text' to find its id.`);
  const access = await authorizeProjectAction(ctx.caller, item.projectId, scope);
  // Same answer as a missing item, so ids can't be probed.
  if (!access.ok && access.status === 403 && !grantCoversProject(ctx.caller, item.projectId)) {
    throw new ToolError(`Item '${id}' not found. Use kpp_list with 'text' to find its id.`);
  }
  if (!access.ok) throw new ToolError(access.error);
  return item;
}

// ─── Output ─────────────────────────────────────────────────────────────────

/**
 * Leaves out empty fields and shortens long notes: agents read a lot of these.
 * Shortened notes get their own key, so an agent can't mistake them for the
 * whole thing and save them back over it.
 */
function toView({ item, view, goal, progress }: ItemInContext, fullNotes = false) {
  const preview = fullNotes ? null : notesPreview(item.notes);
  return {
    id: item.id,
    title: item.title,
    view,
    ...(item.kind === "goal" ? { kind: "goal" } : {}),
    ...(progress ? { steps_done: progress.done, steps_total: progress.total, next_step: progress.nextStep && { id: progress.nextStep.id, title: progress.nextStep.title } } : {}),
    ...(goal ? { goal: { id: goal.id, title: goal.title } } : {}),
    ...(item.status === "active" ? { started: true } : {}),
    ...(item.priority !== "normal" ? { priority: item.priority } : {}),
    ...(item.area ? { area: item.area } : {}),
    ...(item.estimateMinutes ? { estimate_minutes: item.estimateMinutes } : {}),
    ...(item.surfaceOn ? { surface_on: item.surfaceOn } : {}),
    ...(item.dueOn ? { due_on: item.dueOn } : {}),
    ...(item.repeat ? { repeat: { every: item.repeat.every, unit: item.repeat.unit, from: item.repeat.from } } : {}),
    ...(preview ? { notes_preview: preview, notes_length: item.notes.length } : item.notes ? { notes: item.notes } : {}),
    ...(item.links.length > 0 ? { links: item.links } : {}),
    ...(item.lastCompletedAt ? { last_completed_at: item.lastCompletedAt.toISOString(), completed_by: item.completedBy } : {}),
  };
}

async function viewItem(item: ItemRow, clock: Clock, fullNotes = false) {
  const all = await getItems(item.projectId);
  return toView(withContext(all, clock.today).find((c) => c.item.id === item.id)!, fullNotes);
}

const hasPreview = (views: object[]) => views.some((v) => "notes_preview" in v);
const PREVIEW_HINT = "notes_preview is only the start. Call kpp_get for the full notes before answering from them or replacing them.";

function clockInfo(clock: Clock) {
  return {
    today: clock.today,
    weekday: new Date(`${clock.today}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }),
    timezone: clock.timezone,
    ...(clock.timezoneKnown ? {} : { timezone_note: "The user's timezone isn't known, so UTC was used. Pass 'timezone' if you know it." }),
  };
}

const clockFor = (ctx: ToolContext, args: Args) => getClock(ctx.caller.userId, str(args, "timezone"));

// ─── Schemas ────────────────────────────────────────────────────────────────

const KPP_PROP = {
  type: "string",
  description: "Which KPP, as owner/project (e.g. alice/errands). Omit to cover all of the user's KPPs.",
};
const ADD_KPP_PROP = {
  type: "string",
  description: "Which KPP, as owner/project (e.g. alice/errands). Needed only when the user has several: pick by purpose.",
};
const ITEM_PROP = { type: "string", description: "Item id (item_…). Find it with kpp_list." };
const TIMEZONE_PROP = {
  type: "string",
  description: "The user's IANA timezone, e.g. America/New_York, if you know it. Decides what 'today' is.",
};
const ITEM_FIELDS = {
  notes: {
    type: "string",
    description:
      "Markdown, up to 20,000 characters. Put research here in full: findings, steps, parts, prices. Sources go in links. Replaces what's there, so read it with kpp_get first.",
  },
  priority: { type: "string", enum: PRIORITIES },
  area: { type: ["string", "null"], description: "Part of life, e.g. home, family, health. Reuse existing areas." },
  estimate_minutes: {
    type: ["integer", "null"],
    minimum: 1,
    description: "Your best guess at how long it takes. Always set it: it's how 'I have an hour free' finds things that fit.",
  },
  surface_on: {
    type: ["string", "null"],
    description: "YYYY-MM-DD. The first day it makes sense to do this: hidden until then. For 'some time this month' use today. Move it later to snooze.",
  },
  due_on: { type: ["string", "null"], description: "YYYY-MM-DD. The last day to do it, such as a warranty ending or the end of 'some time this month'." },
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

export const KPP_TOOLS: ToolDef[] = [
  {
    name: "kpp_what_now",
    title: "What should I work on?",
    description:
      "Answers 'what should I work on?' and 'I have an hour free, what can I do?' from the user's KPPs (Keyzor personal projects): what needs attention, what's in progress, a few backlog ideas, and what's coming up. Works from any folder.",
    scope: "features:read",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        kpp: KPP_PROP,
        area: { type: "string", description: "Only this area, e.g. home." },
        minutes: { type: "integer", minimum: 1, description: "How much time the user has. Leaves out backlog ideas that take longer, and marks what fits." },
        timezone: TIMEZONE_PROP,
      },
    },
    handler: async (args, ctx) => {
      const kpps = await requireKpps(ctx, args, "features:read");
      const clock = await clockFor(ctx, args);
      const minutes = minutesArg(args, "minutes") ?? undefined;
      const { items, view } = await loadItems(kpps);
      const result = whatNow(items, clock, { area: str(args, "area"), minutes });
      const show = (c: ItemInContext) => {
        const fits = minutes === undefined ? null : fitsIn(c, minutes);
        return { ...view(c), ...(fits === null ? {} : { fits_time: fits }) };
      };
      const shown = [...result.needsAttention, ...result.inProgress, ...result.backlogPicks, ...result.comingUp].map(view);
      return {
        kpps: kpps.map((k) => k.ref),
        ...clockInfo(clock),
        ...(hasPreview(shown) ? { notes_hint: PREVIEW_HINT } : {}),
        needs_attention: result.needsAttention.map((c) => ({
          ...show(c),
          ...(c.item.dueOn && c.item.dueOn < clock.today ? { overdue: true } : {}),
        })),
        in_progress: result.inProgress.map((c) => ({ ...show(c), ...(c.stale ? { stale: true } : {}) })),
        backlog_picks: result.backlogPicks.map(show),
        coming_up: result.comingUp.map(show),
        ...(result.hiddenAttentionCount > 0 ? { needs_attention_in_other_areas: result.hiddenAttentionCount } : {}),
        guidance:
          minutes === undefined
            ? "Suggest one to three things and say why, weighing deadlines, how much time the user has, and what's stale. Don't read out the whole list."
            : `Suggest one to three things that fit in ${minutes} minutes and say why. Items without fits_time have no estimate: judge from the title. Mention anything overdue even if it doesn't fit.`,
      };
    },
  },
  {
    name: "kpp_add",
    title: "Add to a KPP",
    description:
      "Adds to-dos, reminders, backlog items, or long-term goals to the user's KPP (Keyzor personal project). Use for 'remind me to…', 'add to my backlog', 'put it on my KPP'. Work out real dates yourself, and tell the user what you saved. If an open item has the same title, it's returned instead of adding another.",
    scope: "features:write",
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: {
        kpp: ADD_KPP_PROP,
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
      const kpp = await requireOneKpp(ctx, args);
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
            kpp.id,
            newItemFrom(item),
            actor
          );
          results.push({
            result: added.alreadyExisted ? "already_there" : "added",
            item: await viewItem(added.item, clock),
            ...(added.alreadyExisted ? { note: "Nothing was changed. Use kpp_update to change its dates or details." } : {}),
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
      const undated = results.some((r) => "item" in r && r.item && !("surface_on" in r.item) && !("due_on" in r.item));
      return {
        kpp: kpp.ref,
        ...clockInfo(clock),
        results,
        guidance: undated
          ? "Tell the user in one line what you saved. Something has no date, so also suggest one or two specific times to do it, and set the one they pick with kpp_update."
          : "Tell the user in one line what you saved, including the dates.",
      };
    },
  },
  {
    name: "kpp_list",
    title: "Browse KPPs",
    description:
      "Searches or browses the user's KPPs. Without filters, returns everything still to do. Pass from and to for a calendar view, e.g. next week. Searching by text or goal also finds finished items. Long notes are shortened: use kpp_get to read them.",
    scope: "features:read",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        kpp: KPP_PROP,
        view: { type: "string", enum: ITEM_VIEWS, description: "later: hidden until a future date." },
        area: { type: "string" },
        text: { type: "string", description: "Words to find in titles and notes." },
        goal: { type: "string", description: "Goal id: returns its steps." },
        from: { type: "string", description: "YYYY-MM-DD. First day of a calendar range." },
        to: { type: "string", description: "YYYY-MM-DD. Last day of a calendar range." },
        timezone: TIMEZONE_PROP,
      },
    },
    handler: async (args, ctx) => {
      const kpps = await requireKpps(ctx, args, "features:read");
      const clock = await clockFor(ctx, args);
      const { items, view } = await loadItems(kpps);
      const date = (key: "from" | "to") => {
        const v = str(args, key);
        if (v && !isRealDate(v)) throw new ToolError(`'${key}' must be a real date like 2027-11-23.`);
        return v;
      };
      const found = filterItems(withContext(items, clock.today), {
        view: oneOf<ItemView>(args, "view", ITEM_VIEWS),
        area: str(args, "area"),
        text: str(args, "text"),
        goalId: str(args, "goal"),
        from: date("from"),
        to: date("to"),
      });
      const shown = found.slice(0, 200).map(view);
      return {
        kpps: kpps.map((k) => ({ ref: k.ref, purpose: k.purpose })),
        ...clockInfo(clock),
        total: found.length,
        ...(hasPreview(shown) ? { notes_hint: PREVIEW_HINT } : {}),
        items: shown,
        ...(found.length > 200 ? { note: "Only the first 200 are shown. Narrow it with area, text, or dates." } : {}),
      };
    },
  },
  {
    name: "kpp_get",
    title: "Read one KPP item",
    description: "Returns one item with its full notes and links, such as saved research or how-to steps. For a goal, also lists its steps.",
    scope: "features:read",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: { item: ITEM_PROP, timezone: TIMEZONE_PROP },
      required: ["item"],
    },
    handler: async (args, ctx) => {
      const item = await requireItem(ctx, args, "features:read");
      const clock = await clockFor(ctx, args);
      const all = withContext(await getItems(item.projectId), clock.today);
      const steps = all.filter((c) => c.item.parentId === item.id);
      return {
        item: toView(all.find((c) => c.item.id === item.id)!, true),
        ...(steps.length > 0 ? { steps: steps.map((c) => ({ id: c.item.id, title: c.item.title, view: c.view })) } : {}),
        ...clockInfo(clock),
      };
    },
  },
  {
    name: "kpp_update",
    title: "Update KPP item",
    description:
      "Changes an item: edit it, start it (status active), snooze it (move surface_on), drop it (status dropped), or put it back (status open). Only the fields you send change; null clears one. To finish an item, use kpp_complete.",
    scope: "features:write",
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: {
        item: ITEM_PROP,
        title: { type: "string" },
        kind: { type: "string", enum: KINDS },
        status: { type: "string", enum: ["open", "active", "dropped"] },
        add_note: { type: "string", description: "Adds a dated entry to the end of the notes (Markdown). Prefer this to replacing notes." },
        ...ITEM_FIELDS,
        timezone: TIMEZONE_PROP,
      },
      required: ["item"],
    },
    handler: async (args, ctx) => {
      const item = await requireItem(ctx, args, "features:write");
      if (args.status === "done") throw new ToolError("Use kpp_complete to finish an item.");
      const clock = await clockFor(ctx, args);
      const updated = await updateItem(
        item,
        itemChangesFrom(args),
        getCallerAttribution(ctx.caller),
        clock
      );
      return { item: await viewItem(updated, clock), ...clockInfo(clock) };
    },
  },
  {
    name: "kpp_complete",
    title: "Complete KPP item",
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
