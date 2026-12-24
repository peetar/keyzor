/**
 * KPP (Keyzor personal project) rules (docs/plans/KEYZOR_KPP_SPEC.md §3–§4).
 * Pure functions, no database: dates are YYYY-MM-DD strings, so plain string
 * comparison orders them and no timezone can shift them.
 */

export interface ItemLink {
  label: string;
  url: string;
}

/** The start of long notes, cut at a word. Null when they're short enough to show whole. */
export function notesPreview(notes: string, max = 240): string | null {
  if (notes.length <= max * 1.25) return null;
  const cut = notes.slice(0, max);
  const space = cut.search(/\s\S*$/);
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Notes as one line of plain text, for previews on the page. */
export function plainNotes(notes: string): string {
  return notes
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*\|?[\s:|-]{3,}\|?\s*$/gm, "")
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/\*\*|__|`|\|/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export type RepeatUnit = "day" | "week" | "month" | "year";

export interface ItemRepeat {
  every: number;
  unit: RepeatUnit;
  /** "due": keep to the calendar (rent). "completion": count from when it was done (furnace filter). */
  from: "due" | "completion";
  /** Day of month a calendar repeat aims for, so the 31st survives February. Set by the server. */
  day?: number;
}

export interface ItemSchedule {
  surfaceOn: string | null;
  dueOn: string | null;
}

export type ItemView = "attention" | "in_progress" | "backlog" | "later" | "done" | "dropped";
export const ITEM_VIEWS: ItemView[] = ["attention", "in_progress", "backlog", "later", "done", "dropped"];

/** An item needs attention once it's due within this many days. */
export const DUE_SOON_DAYS = 7;
export const COMING_UP_DAYS = 14;
export const STALE_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

// ─── Dates ──────────────────────────────────────────────────────────────────

function format(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** True only for real calendar dates: rejects "Q1 2027" and 2027-02-30. */
export function isRealDate(value: string): boolean {
  if (!/^[12]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && format(d) === value;
}

export function addDays(date: string, days: number): string {
  return format(new Date(new Date(`${date}T00:00:00Z`).getTime() + days * DAY_MS));
}

export function daysBetween(from: string, to: string): number {
  return Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / DAY_MS);
}

/** Adds calendar months, clamping to the month's last day (Jan 31 + 1 month = Feb 28). */
function addMonths(date: string, months: number, day?: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day ?? d, lastDay));
  return format(first);
}

export function addInterval(date: string, count: number, unit: RepeatUnit, day?: number): string {
  switch (unit) {
    case "day":
      return addDays(date, count);
    case "week":
      return addDays(date, count * 7);
    case "month":
      return addMonths(date, count, day);
    case "year":
      return addMonths(date, count * 12, day);
  }
}

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The calendar date at an instant, in a timezone. */
export function dateIn(timezone: string, instant: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// ─── Views ──────────────────────────────────────────────────────────────────

export function viewOf(item: ItemSchedule & { status: string }, today: string): ItemView {
  if (item.status === "done") return "done";
  if (item.status === "dropped") return "dropped";
  if (item.dueOn && item.dueOn <= addDays(today, DUE_SOON_DAYS)) return "attention";
  if (item.surfaceOn) return item.surfaceOn > today ? "later" : "attention";
  return item.status === "active" ? "in_progress" : "backlog";
}

// ─── Repeats ────────────────────────────────────────────────────────────────

/** Fills in the day a calendar repeat aims for, from the item's current dates. */
export function anchorRepeat(repeat: ItemRepeat | null, schedule: ItemSchedule): ItemRepeat | null {
  if (!repeat) return null;
  const { day: _day, ...rest } = repeat;
  const anchor = schedule.dueOn ?? schedule.surfaceOn;
  if (rest.from !== "due" || (rest.unit !== "month" && rest.unit !== "year") || !anchor) return rest;
  return { ...rest, day: Number(anchor.slice(8)) };
}

/** The dates of the next occurrence after completing one. The lead time between surfacing and due is kept. */
export function nextOccurrence(schedule: ItemSchedule, repeat: ItemRepeat, completedOn: string): ItemSchedule {
  const anchor = schedule.dueOn ?? schedule.surfaceOn;
  let next: string;
  if (repeat.from === "completion" || !anchor) {
    next = addInterval(completedOn, repeat.every, repeat.unit);
  } else {
    // Always moves at least one interval, and skips occurrences that were missed.
    let n = 1;
    do {
      next = addInterval(anchor, repeat.every * n, repeat.unit, repeat.day);
      n++;
    } while (next <= completedOn);
  }
  if (!schedule.dueOn) return { surfaceOn: next, dueOn: null };
  const lead = schedule.surfaceOn ? daysBetween(schedule.surfaceOn, schedule.dueOn) : null;
  return { surfaceOn: lead === null ? null : addDays(next, -lead), dueOn: next };
}

// ─── Titles ─────────────────────────────────────────────────────────────────

/** Titles that differ only in case, punctuation, or spacing are the same item. */
export function titleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const FILLER = new Set(["a", "an", "the", "to", "for", "of", "in", "on", "at", "and", "my", "our", "its", "get", "take", "do"]);

function keywords(title: string): Set<string> {
  return new Set(titleKey(title).split(" ").filter((w) => w && !FILLER.has(w)));
}

/** At least half of the two titles' meaningful words are shared. */
export function titlesLookSimilar(a: string, b: string): boolean {
  const x = keywords(a);
  const y = keywords(b);
  if (x.size === 0 || y.size === 0) return false;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / (x.size + y.size - shared) >= 0.5;
}

// ─── Ranking ────────────────────────────────────────────────────────────────

const PRIORITY_RANK: Record<string, number> = { high: 0, normal: 1, low: 2 };

export function comparePriority(a: { priority: string }, b: { priority: string }): number {
  return (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1);
}

/** Stable within a day, reshuffled the next: rotates equal-priority backlog picks. */
export function dailyRank(id: string, today: string): number {
  let h = 0x811c9dc5;
  for (const c of `${today}:${id}`) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 0x01000193);
  }
  // FNV-1a's high bits barely move for similar inputs; mix before comparing.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return h >>> 0;
}
