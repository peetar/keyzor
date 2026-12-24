/**
 * Items on personal lists (docs/plans/KEYZOR_PERSONAL_LISTS_SPEC.md).
 * Callers must already have authorized access to the project.
 *
 * The production driver (neon-http) has no interactive transactions, so
 * completing and rolling an item forward is one conditional UPDATE.
 */
import crypto from "crypto";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, ensureDatabaseReady } from "@/db";
import * as schema from "@/db/schema";
import {
  addDays,
  anchorRepeat,
  COMING_UP_DAYS,
  comparePriority,
  dailyRank,
  dateIn,
  daysBetween,
  isRealDate,
  isValidTimezone,
  nextOccurrence,
  STALE_DAYS,
  titleKey,
  titlesLookSimilar,
  viewOf,
  type ItemLink,
  type ItemRepeat,
  type ItemView,
} from "@/lib/items/rules";

export type ItemRow = typeof schema.items.$inferSelect;
type ItemUpdate = Partial<typeof schema.items.$inferInsert>;

/** A problem with the request, worded for the user or agent. */
export class ItemError extends Error {}

export interface ItemActor {
  actorName: string;
  actorType: "agent" | "human";
  actorUserId: string;
  grantId: string | null;
}

export interface Clock {
  today: string;
  timezone: string;
  /** False when no timezone is known and UTC is a guess. */
  timezoneKnown: boolean;
}

/** Fields shared by add and update. `null` clears a field; `undefined` leaves it alone. */
export interface ItemFields {
  notes?: string;
  priority?: ItemRow["priority"];
  area?: string | null;
  effort?: ItemRow["effort"];
  surfaceOn?: string | null;
  dueOn?: string | null;
  repeat?: ItemRepeat | null;
  links?: ItemLink[];
  /** Goal this is a step of. */
  goalId?: string | null;
}

export interface NewItem extends ItemFields {
  title: string;
  kind?: ItemRow["kind"];
  status?: "open" | "active";
}

export interface ItemChanges extends ItemFields {
  title?: string;
  kind?: ItemRow["kind"];
  status?: "open" | "active" | "dropped";
  /** Appended as a dated line, so devices don't overwrite each other's notes. */
  addNote?: string;
}

const MAX_TITLE = 300;
const MAX_NOTES = 20_000;
const MAX_AREA = 40;
const MAX_LINKS = 20;

// ─── Clock ──────────────────────────────────────────────────────────────────

/**
 * What "today" is for a user: the timezone passed in, else the saved one, else
 * UTC. The first real timezone an agent passes is saved, so devices that don't
 * pass one (and the web page) agree on the date.
 */
export async function getClock(userId: string, passedTimezone?: string, now = new Date()): Promise<Clock> {
  await ensureDatabaseReady();
  if (passedTimezone !== undefined && !isValidTimezone(passedTimezone)) {
    throw new ItemError(`'${passedTimezone}' isn't a timezone. Use an IANA name like 'America/New_York'.`);
  }
  const [user] = await db
    .select({ timezone: schema.users.timezone })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  const saved = user?.timezone ?? null;
  if (passedTimezone && !saved && !["UTC", "GMT", "Etc/UTC"].includes(passedTimezone)) {
    await db
      .update(schema.users)
      .set({ timezone: passedTimezone })
      .where(and(eq(schema.users.id, userId), isNull(schema.users.timezone)));
  }
  const timezone = passedTimezone ?? saved ?? "UTC";
  return { today: dateIn(timezone, now), timezone, timezoneKnown: Boolean(passedTimezone ?? saved) };
}

// ─── Reading ────────────────────────────────────────────────────────────────

/** Personal lists a user owns or collaborates on. */
export async function getPersonalLists(userId: string) {
  await ensureDatabaseReady();
  const memberships = await db
    .select({ projectId: schema.projectCollaborators.projectId })
    .from(schema.projectCollaborators)
    .where(eq(schema.projectCollaborators.userId, userId));
  const joined = new Set(memberships.map((m) => m.projectId));
  const lists = await db
    .select()
    .from(schema.projects)
    .where(
      and(
        eq(schema.projects.type, "personal"),
        joined.size > 0
          ? sql`(${schema.projects.ownerId} = ${userId} OR ${inArray(schema.projects.id, [...joined])})`
          : eq(schema.projects.ownerId, userId)
      )
    )
    .orderBy(asc(schema.projects.createdAt));
  return lists;
}

export async function getItem(id: string): Promise<ItemRow | null> {
  await ensureDatabaseReady();
  const [row] = await db.select().from(schema.items).where(eq(schema.items.id, id));
  return row ?? null;
}

export async function getItems(projectId: string): Promise<ItemRow[]> {
  await ensureDatabaseReady();
  return db
    .select()
    .from(schema.items)
    .where(eq(schema.items.projectId, projectId))
    .orderBy(asc(schema.items.createdAt), asc(schema.items.id));
}

export interface GoalProgress {
  done: number;
  total: number;
  nextStep: { id: string; title: string } | null;
}

export interface ItemInContext {
  item: ItemRow;
  view: ItemView;
  /** The goal this is a step of. */
  goal: ItemRow | null;
  /** Goals only. */
  progress: GoalProgress | null;
}

const isOpen = (i: ItemRow) => i.status === "open" || i.status === "active";

function goalProgress(goal: ItemRow, all: ItemRow[]): GoalProgress {
  const steps = all.filter((i) => i.parentId === goal.id && i.status !== "dropped");
  const next = steps
    .filter(isOpen)
    .sort((a, b) => Number(b.status === "active") - Number(a.status === "active") || comparePriority(a, b))[0];
  return {
    done: steps.filter((s) => s.status === "done").length,
    total: steps.length,
    nextStep: next ? { id: next.id, title: next.title } : null,
  };
}

export function withContext(all: ItemRow[], today: string): ItemInContext[] {
  const byId = new Map(all.map((i) => [i.id, i]));
  return all.map((item) => ({
    item,
    view: viewOf(item, today),
    goal: (item.parentId && byId.get(item.parentId)) || null,
    progress: item.kind === "goal" ? goalProgress(item, all) : null,
  }));
}

/** Steps of a live goal stay under that goal rather than crowding the backlog. */
function isTuckedUnderGoal(c: ItemInContext): boolean {
  return c.view === "backlog" && c.goal !== null && isOpen(c.goal);
}

function areaOf(c: ItemInContext): string | null {
  return c.item.area ?? c.goal?.area ?? null;
}

const LAST = "9999-12-31";

const compareDates = (a: ItemInContext, b: ItemInContext) => {
  const x = a.item.dueOn ?? a.item.surfaceOn ?? LAST;
  const y = b.item.dueOn ?? b.item.surfaceOn ?? LAST;
  return x < y ? -1 : x > y ? 1 : comparePriority(a.item, b.item);
};
const compareSurface = (a: ItemInContext, b: ItemInContext) => {
  const x = a.item.surfaceOn ?? LAST;
  const y = b.item.surfaceOn ?? LAST;
  return x < y ? -1 : x > y ? 1 : 0;
};
const compareCompleted = (a: ItemInContext, b: ItemInContext) =>
  (b.item.lastCompletedAt?.getTime() ?? 0) - (a.item.lastCompletedAt?.getTime() ?? 0);
const comparePriorityOnly = (a: ItemInContext, b: ItemInContext) => comparePriority(a.item, b.item);

/** Every view in display order, with steps tucked under their goals. */
export function groupByView(contexts: ItemInContext[]): Record<ItemView, ItemInContext[]> {
  const pick = (view: ItemView) => contexts.filter((c) => c.view === view && !isTuckedUnderGoal(c));
  return {
    attention: pick("attention").sort(compareDates),
    in_progress: pick("in_progress").sort(comparePriorityOnly),
    backlog: pick("backlog").sort(comparePriorityOnly),
    later: pick("later").sort(compareSurface),
    done: pick("done").sort(compareCompleted),
    dropped: pick("dropped"),
  };
}

export interface ItemFilter {
  view?: ItemView;
  area?: string;
  text?: string;
  goalId?: string;
}

/** Without a view, returns everything that isn't done or dropped, unless searching by text or goal. */
export function filterItems(contexts: ItemInContext[], filter: ItemFilter): ItemInContext[] {
  const words = filter.text ? titleKey(filter.text).split(" ").filter(Boolean) : [];
  const area = filter.area?.trim().toLowerCase();
  const matches = (c: ItemInContext) =>
    (!area || areaOf(c) === area) &&
    (!filter.goalId || c.item.parentId === filter.goalId) &&
    words.every((w) => titleKey(`${c.item.title} ${c.item.notes}`).includes(w));

  if (filter.view && !filter.goalId && words.length === 0) {
    return groupByView(contexts)[filter.view].filter(matches);
  }
  const includeClosed = Boolean(filter.goalId || words.length > 0);
  return contexts.filter(
    (c) => matches(c) && (filter.view ? c.view === filter.view : includeClosed || isOpen(c.item))
  );
}

export interface WhatNow {
  needsAttention: ItemInContext[];
  inProgress: Array<ItemInContext & { stale: boolean }>;
  backlogPicks: ItemInContext[];
  comingUp: ItemInContext[];
  /** Items needing attention that the area filter hid. */
  hiddenAttentionCount: number;
}

const EFFORT_RANK = { quick: 0, hours: 1, day_plus: 2 } as const;

export function whatNow(
  all: ItemRow[],
  clock: Clock,
  filter: { area?: string; maxEffort?: keyof typeof EFFORT_RANK } = {}
): WhatNow {
  const { today } = clock;
  const contexts = withContext(all, today);
  const area = filter.area?.trim().toLowerCase();
  const inArea = (c: ItemInContext) => !area || areaOf(c) === area;
  const views = groupByView(contexts);
  const horizon = addDays(today, COMING_UP_DAYS);
  const soon = (d: string | null) => d !== null && d > today && d <= horizon;

  return {
    needsAttention: views.attention.filter(inArea),
    inProgress: views.in_progress.filter(inArea).map((c) => ({
      ...c,
      stale: daysBetween(dateIn(clock.timezone, c.item.updatedAt), today) >= STALE_DAYS,
    })),
    backlogPicks: views.backlog
      .filter(inArea)
      // Unknown effort is kept: better to suggest it than to hide it for good.
      .filter((c) => !filter.maxEffort || !c.item.effort || EFFORT_RANK[c.item.effort] <= EFFORT_RANK[filter.maxEffort])
      .sort((a, b) => comparePriority(a.item, b.item) || dailyRank(a.item.id, today) - dailyRank(b.item.id, today))
      .slice(0, 5),
    comingUp: contexts
      .filter((c) => isOpen(c.item) && c.view !== "attention" && (soon(c.item.surfaceOn) || soon(c.item.dueOn)))
      .filter(inArea)
      .sort(compareDates),
    hiddenAttentionCount: views.attention.filter((c) => !inArea(c)).length,
  };
}

// ─── Validation ─────────────────────────────────────────────────────────────

function cleanTitle(title: string): string {
  const t = title.trim();
  if (!t) throw new ItemError("An item needs a title.");
  if (t.length > MAX_TITLE) throw new ItemError(`Titles can be at most ${MAX_TITLE} characters. Put details in notes.`);
  return t;
}

function checkNotes(notes: string): string {
  if (notes.length > MAX_NOTES) throw new ItemError(`Notes can be at most ${MAX_NOTES} characters.`);
  return notes;
}

function cleanArea(area: string | null): string | null {
  const a = area?.trim().toLowerCase() || null;
  if (a && a.length > MAX_AREA) throw new ItemError(`Areas can be at most ${MAX_AREA} characters.`);
  return a;
}

function checkSchedule(surfaceOn: string | null, dueOn: string | null): void {
  for (const [name, value] of [["surface_on", surfaceOn], ["due_on", dueOn]] as const) {
    if (value !== null && !isRealDate(value)) {
      throw new ItemError(`'${name}' must be a real date like 2027-11-23, not '${value}'. Work out the date first.`);
    }
  }
  if (surfaceOn && dueOn && surfaceOn > dueOn) {
    throw new ItemError(`This would stay hidden until ${surfaceOn}, after it's due on ${dueOn}. Change one of the dates.`);
  }
}

function checkRepeat(repeat: ItemRepeat | null): void {
  if (!repeat) return;
  if (!Number.isInteger(repeat.every) || repeat.every < 1 || repeat.every > 1000) {
    throw new ItemError("'repeat.every' must be a whole number from 1 to 1000.");
  }
  if (!["day", "week", "month", "year"].includes(repeat.unit)) {
    throw new ItemError("'repeat.unit' must be day, week, month, or year.");
  }
  if (repeat.from !== "due" && repeat.from !== "completion") {
    throw new ItemError("'repeat.from' must be 'due' or 'completion'.");
  }
}

function cleanLinks(links: ItemLink[]): ItemLink[] {
  if (links.length > MAX_LINKS) throw new ItemError(`An item can have at most ${MAX_LINKS} links.`);
  return links.map(({ label, url }) => {
    let parsed: URL | null = null;
    try {
      parsed = new URL(url);
    } catch {}
    // Links are rendered as hrefs, so javascript: and friends must never be stored.
    if (!parsed || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) {
      throw new ItemError(`'${url}' isn't a web address. Links must start with https:// or http://.`);
    }
    return { label: label.trim() || parsed.hostname, url: parsed.toString() };
  });
}

function checkGoal(goalId: string, projectId: string, goal: ItemRow | null): void {
  if (!goal || goal.projectId !== projectId) throw new ItemError(`Goal '${goalId}' isn't on this list.`);
  if (goal.kind !== "goal") {
    throw new ItemError(`'${goal.title}' is a to-do, not a goal. Set its kind to 'goal' before adding steps.`);
  }
}

// ─── Writing ────────────────────────────────────────────────────────────────

async function log(item: ItemRow, actor: ItemActor, action: string, details: string): Promise<void> {
  await db.insert(schema.activityLogs).values({
    id: `act_${crypto.randomBytes(5).toString("hex")}`,
    projectId: item.projectId,
    itemId: item.id,
    actorType: actor.actorType,
    actorName: actor.actorName,
    actorUserId: actor.actorUserId,
    grantId: actor.grantId,
    action,
    details,
  });
}

export interface AddResult {
  item: ItemRow;
  /** An open item with this title was already there; nothing was added or changed. */
  alreadyExisted: boolean;
  possibleDuplicates: ItemRow[];
}

export async function addItem(projectId: string, input: NewItem, actor: ItemActor): Promise<AddResult> {
  const title = cleanTitle(input.title);
  const kind = input.kind ?? "todo";
  const surfaceOn = input.surfaceOn ?? null;
  const dueOn = input.dueOn ?? null;
  checkSchedule(surfaceOn, dueOn);
  checkRepeat(input.repeat ?? null);

  const existing = await getItems(projectId);
  const parentId = input.goalId ?? null;
  if (parentId) {
    if (kind === "goal") throw new ItemError("A goal can't be a step of another goal.");
    checkGoal(parentId, projectId, existing.find((i) => i.id === parentId) ?? null);
  }

  const open = existing.filter(isOpen);
  const same = open.find((i) => i.parentId === parentId && titleKey(i.title) === titleKey(title));
  if (same) return { item: same, alreadyExisted: true, possibleDuplicates: [] };

  const [item] = await db
    .insert(schema.items)
    .values({
      id: `item_${crypto.randomBytes(5).toString("hex")}`,
      projectId,
      kind,
      parentId,
      title,
      notes: checkNotes(input.notes ?? ""),
      status: input.status ?? "open",
      priority: input.priority ?? "normal",
      area: cleanArea(input.area ?? null),
      effort: input.effort ?? null,
      surfaceOn,
      dueOn,
      repeat: anchorRepeat(input.repeat ?? null, { surfaceOn, dueOn }),
      links: cleanLinks(input.links ?? []),
      createdBy: actor.actorName,
    })
    .returning();
  await log(item, actor, "Added Item", `Added '${title}'.`);
  return { item, alreadyExisted: false, possibleDuplicates: open.filter((i) => titlesLookSimilar(i.title, title)).slice(0, 5) };
}

export async function updateItem(current: ItemRow, changes: ItemChanges, actor: ItemActor, clock: Clock): Promise<ItemRow> {
  if (changes.notes !== undefined && changes.addNote !== undefined) {
    throw new ItemError("Pass either notes (replaces them) or add_note (appends), not both.");
  }
  const set: ItemUpdate = {};
  const summary: string[] = [];

  if (changes.title !== undefined) {
    set.title = cleanTitle(changes.title);
    summary.push(`renamed to '${set.title}'`);
  }
  if (changes.notes !== undefined) {
    set.notes = checkNotes(changes.notes);
    summary.push("notes changed");
  }
  if (changes.priority !== undefined) {
    set.priority = changes.priority;
    summary.push(`priority ${changes.priority}`);
  }
  if (changes.area !== undefined) {
    set.area = cleanArea(changes.area);
    summary.push(`area ${set.area ?? "cleared"}`);
  }
  if (changes.effort !== undefined) {
    set.effort = changes.effort;
    summary.push(`effort ${changes.effort ?? "cleared"}`);
  }
  if (changes.links !== undefined) {
    set.links = cleanLinks(changes.links);
    summary.push("links changed");
  }

  if (changes.surfaceOn !== undefined || changes.dueOn !== undefined || changes.repeat !== undefined) {
    const surfaceOn = changes.surfaceOn !== undefined ? changes.surfaceOn : current.surfaceOn;
    const dueOn = changes.dueOn !== undefined ? changes.dueOn : current.dueOn;
    const repeat = changes.repeat !== undefined ? changes.repeat : current.repeat;
    checkSchedule(surfaceOn, dueOn);
    checkRepeat(repeat);
    if (changes.surfaceOn !== undefined) {
      set.surfaceOn = surfaceOn;
      summary.push(surfaceOn ? `hidden until ${surfaceOn}` : "no longer hidden");
    }
    if (changes.dueOn !== undefined) {
      set.dueOn = dueOn;
      summary.push(dueOn ? `due ${dueOn}` : "due date cleared");
    }
    if (changes.repeat !== undefined) summary.push(repeat ? `repeats every ${repeat.every} ${repeat.unit}` : "no longer repeats");
    if (repeat || changes.repeat !== undefined) set.repeat = anchorRepeat(repeat, { surfaceOn, dueOn });
  }

  const kind = changes.kind ?? current.kind;
  const parentId = changes.goalId !== undefined ? changes.goalId : current.parentId;
  if (changes.kind !== undefined || changes.goalId !== undefined) {
    if (kind === "goal" && parentId) throw new ItemError("A goal can't be a step of another goal.");
    if (current.kind === "goal" && kind === "todo") {
      const [step] = await db
        .select({ id: schema.items.id })
        .from(schema.items)
        .where(eq(schema.items.parentId, current.id))
        .limit(1);
      if (step) throw new ItemError("This goal has steps, so it can't become a to-do.");
    }
    if (changes.goalId) checkGoal(changes.goalId, current.projectId, await getItem(changes.goalId));
    if (changes.kind !== undefined) set.kind = kind;
    if (changes.goalId !== undefined) set.parentId = parentId;
    summary.push(changes.kind !== undefined ? `now a ${kind === "goal" ? "goal" : "to-do"}` : parentId ? "added to a goal" : "removed from its goal");
  }

  if (changes.status !== undefined) {
    set.status = changes.status;
    // Reopening undoes a completion, so the item can be completed again today.
    if (changes.status !== "dropped") {
      set.lastCompletedAt = null;
      set.completedBy = null;
    }
    summary.push({ open: "moved to the backlog", active: "started", dropped: "dropped" }[changes.status]);
  }

  const values: Record<string, unknown> = { ...set };
  if (changes.addNote !== undefined) {
    const line = `${clock.today}: ${changes.addNote.trim()}`;
    checkNotes(current.notes + line);
    values.notes = sql`CASE WHEN ${schema.items.notes} = '' THEN ${line} ELSE ${schema.items.notes} || E'\n' || ${line} END`;
    summary.push("note added");
  }
  if (Object.keys(values).length === 0) throw new ItemError("Nothing to change. Pass at least one field.");

  const [updated] = await db
    .update(schema.items)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(schema.items.id, current.id))
    .returning();
  if (!updated) throw new ItemError("This item was deleted.");
  await log(updated, actor, "Updated Item", `'${updated.title}': ${summary.join(", ")}.`);
  return updated;
}

export interface CompleteResult {
  item: ItemRow;
  outcome: "completed" | "rolled_forward" | "already_done";
  /** For a completed goal: steps that are still open. */
  openSteps: ItemRow[];
}

export async function completeItem(id: string, actor: ItemActor, clock: Clock, now = new Date()): Promise<CompleteResult> {
  const current = await getItem(id);
  if (!current) throw new ItemError(`Item '${id}' not found.`);
  if (current.status === "dropped") throw new ItemError(`'${current.title}' was dropped. Set its status to 'open' first.`);

  const doneToday =
    current.repeat !== null &&
    current.lastCompletedAt !== null &&
    dateIn(clock.timezone, current.lastCompletedAt) === clock.today;
  if (current.status === "done" || doneToday) return { item: current, outcome: "already_done", openSteps: [] };

  const next = current.repeat
    ? nextOccurrence(current, current.repeat, clock.today)
    : null;

  const [updated] = await db
    .update(schema.items)
    .set({
      status: next ? "open" : "done",
      ...(next ?? {}),
      lastCompletedAt: now,
      completedBy: actor.actorName,
      updatedAt: now,
    })
    .where(
      and(
        eq(schema.items.id, id),
        ne(schema.items.status, "done"),
        // Someone else completing it since we read it makes this match nothing.
        current.lastCompletedAt
          ? eq(schema.items.lastCompletedAt, current.lastCompletedAt)
          : isNull(schema.items.lastCompletedAt)
      )
    )
    .returning();

  if (!updated) {
    const latest = await getItem(id);
    if (!latest) throw new ItemError("This item was deleted.");
    return { item: latest, outcome: "already_done", openSteps: [] };
  }

  const nextDate = updated.surfaceOn ?? updated.dueOn;
  await log(updated, actor, "Completed Item", `Completed '${updated.title}'.${next ? ` Comes back ${nextDate}.` : ""}`);
  const openSteps =
    updated.kind === "goal" && !next
      ? (await db.select().from(schema.items).where(eq(schema.items.parentId, id))).filter(isOpen)
      : [];
  return { item: updated, outcome: next ? "rolled_forward" : "completed", openSteps };
}
