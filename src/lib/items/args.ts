/** Turns untrusted item arguments (agent tool calls and web requests) into service input. */
import { linksArg, str, ToolError, type Args } from "@/lib/mcp/tool-helpers";
import type { ItemRepeat } from "@/lib/items/rules";
import type { ItemChanges, ItemFields, NewItem } from "@/lib/services/item-service";

export const KINDS = ["todo", "goal"] as const;
export const PRIORITIES = ["low", "normal", "high"] as const;

export function oneOf<T extends string>(args: Args, key: string, allowed: readonly T[]): T | undefined {
  const v = str(args, key);
  if (v === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(v)) throw new ToolError(`'${key}' must be one of: ${allowed.join(", ")}.`);
  return v as T;
}

export function minutesArg(args: Args, key: string): number | null | undefined {
  const v = args[key];
  if (v === undefined || v === null) return v;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) throw new ToolError(`'${key}' must be a whole number of minutes.`);
  return v;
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
    estimateMinutes: minutesArg(args, "estimate_minutes"),
    surfaceOn: clearable(args, "surface_on"),
    dueOn: clearable(args, "due_on"),
    repeat: repeatArg(args),
    links: links?.map((l) => ({ label: l.label, url: l.url ?? "" })),
    goalId: clearable(args, "goal"),
  };
}

export function newItemFrom(args: Args): NewItem {
  return {
    ...itemFields(args),
    title: str(args, "title", true),
    kind: oneOf(args, "kind", KINDS),
    status: oneOf(args, "status", ["open", "active"] as const),
  };
}

export function itemChangesFrom(args: Args): ItemChanges {
  return {
    ...itemFields(args),
    title: args.title === "" ? "" : str(args, "title"),
    kind: oneOf(args, "kind", KINDS),
    status: oneOf(args, "status", ["open", "active", "dropped"] as const),
    addNote: str(args, "add_note"),
  };
}
