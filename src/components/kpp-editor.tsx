"use client";
/**
 * Editing for the KPP page (docs/plans/KEYZOR_KPP_SPEC.md §6). The page itself is
 * rendered on the server; these pieces send a change, then refresh it.
 */
import React, { createContext, useContext, useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Circle, Pencil, Plus, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import type { ItemLink, ItemRepeat, RepeatUnit } from "@/lib/items/rules";

/** An item as the page sends it to the browser. */
export interface EditableItem {
  id: string;
  title: string;
  notes: string;
  kind: "todo" | "goal";
  status: "open" | "active" | "done" | "dropped";
  priority: "low" | "normal" | "high";
  area: string | null;
  estimateMinutes: number | null;
  surfaceOn: string | null;
  dueOn: string | null;
  repeat: ItemRepeat | null;
  links: ItemLink[];
  goalId: string | null;
  /** When the page read it, to notice changes made since. */
  updatedAt: string;
}

export interface KppDetails {
  id: string;
  name: string;
  description: string;
  slug: string;
  ref: string;
}

interface Toast {
  text: string;
  isError?: boolean;
  undo?: () => void;
}

type Editing = { item: EditableItem | null; title: string; goalId: string | null };

interface Editor {
  busy: boolean;
  goals: Array<{ id: string; title: string }>;
  add: (fields: Record<string, unknown>) => Promise<string | null>;
  openNew: (title: string, goalId: string | null) => void;
  openEdit: (item: EditableItem) => void;
  finish: (item: EditableItem) => void;
  reopen: (item: EditableItem) => void;
}

const EditorContext = createContext<Editor | null>(null);

function useEditor(): Editor {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("KPP editing controls must be inside KppEditor.");
  return editor;
}

/** Sends JSON and returns the data, or throws an Error worded for the user. */
async function send<T = unknown>(method: "POST" | "PATCH", url: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("Couldn't reach KEYZOR. Check your connection and try again.");
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) throw new Error(json?.error || "Something went wrong. Try again.");
  return json.data as T;
}

function shortDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

const INPUT =
  "w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500";
const PRIMARY = "px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold";
const SECONDARY =
  "px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-50 text-sm font-semibold text-slate-700";
const ICON_BUTTON = "p-2 rounded-lg text-slate-500 hover:text-indigo-700 hover:bg-slate-100 disabled:opacity-50";

// ─── Provider ───────────────────────────────────────────────────────────────

export function KppEditor({
  projectId,
  goals,
  timezoneKnown,
  children,
}: {
  projectId: string;
  goals: Array<{ id: string; title: string }>;
  timezoneKnown: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [sending, setSending] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const refresh = () => startTransition(() => router.refresh());

  // "Today" depends on it, so save the browser's timezone if no agent has yet.
  useEffect(() => {
    if (timezoneKnown) return;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!timezone) return;
    send("POST", "/api/v1/user/timezone", { timezone }).then(
      () => router.refresh(),
      () => {} // The page still works on UTC.
    );
  }, [timezoneKnown, router]);

  useEffect(() => {
    if (!toast || toast.isError) return;
    const timer = setTimeout(() => setToast(null), 12_000);
    return () => clearTimeout(timer);
  }, [toast]);

  const run = async (work: () => Promise<Toast>) => {
    setSending(true);
    try {
      setToast(await work());
    } catch (e) {
      setToast({ text: (e as Error).message, isError: true });
    } finally {
      setSending(false);
      refresh();
    }
  };

  const editor: Editor = {
    busy: sending || refreshing,
    goals,
    /** Returns an error message, or null when it was saved. */
    add: async (fields) => {
      setSending(true);
      try {
        const added = await send<{ item: { title: string }; alreadyExisted: boolean; similarTitles: string[] }>(
          "POST",
          `/api/v1/projects/${projectId}/items`,
          fields
        );
        setToast({
          text: added.alreadyExisted
            ? `“${added.item.title}” is already here, so nothing was added.`
            : added.similarTitles.length > 0
              ? `Added “${added.item.title}”. It looks similar to “${added.similarTitles[0]}”.`
              : `Added “${added.item.title}”.`,
        });
        refresh();
        return null;
      } catch (e) {
        return (e as Error).message;
      } finally {
        setSending(false);
      }
    },
    openNew: (title, goalId) => setEditing({ item: null, title, goalId }),
    openEdit: (item) => setEditing({ item, title: item.title, goalId: item.goalId }),
    finish: (item) =>
      run(async () => {
        const r = await send<{
          outcome: "completed" | "rolled_forward" | "already_done";
          title: string;
          completedBy: string | null;
          nextOn: string | null;
          openSteps: number;
          undo: unknown;
        }>("POST", `/api/v1/items/${item.id}/complete`, {});
        if (r.outcome === "already_done") {
          return { text: `“${r.title}” was already finished by ${r.completedBy ?? "someone"}.` };
        }
        const extra = r.nextOn
          ? ` It comes back ${shortDate(r.nextOn)}.`
          : r.openSteps > 0
            ? ` ${r.openSteps} step${r.openSteps === 1 ? " is" : "s are"} still open.`
            : "";
        return {
          text: `Finished “${r.title}”.${extra}`,
          undo: () =>
            run(async () => {
              await send("POST", `/api/v1/items/${item.id}/undo`, r.undo);
              return { text: `“${r.title}” is back.` };
            }),
        };
      }),
    reopen: (item) =>
      run(async () => {
        await send("PATCH", `/api/v1/items/${item.id}`, { status: "open" });
        return { text: `“${item.title}” is back.` };
      }),
  };

  return (
    <EditorContext.Provider value={editor}>
      {children}
      {editing && (
        <ItemDialog
          key={editing.item?.id ?? "new"}
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={(text) => {
            setEditing(null);
            if (text) setToast({ text });
            refresh();
          }}
        />
      )}
      {/* Always present, so screen readers announce what appears in it. */}
      <div role="status" className="fixed inset-x-0 bottom-4 z-40 px-4 flex justify-center pointer-events-none">
        {toast && (
          <div
            className={`pointer-events-auto max-w-md flex items-center gap-3 rounded-xl px-4 py-2.5 text-sm text-white shadow-lg ${toast.isError ? "bg-rose-700" : "bg-slate-900"}`}
          >
            <span className="break-words min-w-0">{toast.text}</span>
            {toast.undo && (
              <button type="button" onClick={toast.undo} disabled={editor.busy} className="font-semibold underline shrink-0 py-1">
                Undo
              </button>
            )}
            <button type="button" onClick={() => setToast(null)} aria-label="Dismiss" className="shrink-0 p-1">
              <X className="w-4 h-4" aria-hidden />
            </button>
          </div>
        )}
      </div>
    </EditorContext.Provider>
  );
}

// ─── Controls on the page ───────────────────────────────────────────────────

/** Type a title and press Enter, or open the full form. */
export function QuickAdd({ goalId = null }: { goalId?: string | null }) {
  const { busy, add, openNew } = useEditor();
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const label = goalId ? "Add a step" : "Add something";

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!title.trim() || busy) return;
        const problem = await add({ title: title.trim(), ...(goalId ? { goal: goalId } : {}) });
        setError(problem);
        if (!problem) setTitle("");
      }}
    >
      <div className="flex gap-2">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={300}
          aria-label={label}
          placeholder={`${label}…`}
          enterKeyHint="done"
          className={INPUT}
        />
        <button
          type="button"
          onClick={() => {
            openNew(title.trim(), goalId);
            setTitle("");
            setError(null);
          }}
          aria-label={`${label} with dates and details`}
          title="Add with dates and details"
          className="px-3 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700"
        >
          <SlidersHorizontal className="w-4 h-4" aria-hidden />
        </button>
        <button type="submit" disabled={busy || !title.trim()} className={`${PRIMARY} inline-flex items-center gap-1.5`}>
          <Plus className="w-4 h-4" aria-hidden />
          Add
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-1.5 text-xs text-rose-700">
          {error}
        </p>
      )}
    </form>
  );
}

export function FinishButton({ item }: { item: EditableItem }) {
  const { busy, finish, reopen } = useEditor();
  const closed = item.status === "done" || item.status === "dropped";
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => (closed ? reopen(item) : finish(item))}
      aria-label={`${closed ? "Put back" : "Finish"} ${item.title}`}
      title={closed ? "Put back" : "Finish"}
      className={`group ${ICON_BUTTON} shrink-0`}
    >
      {closed ? (
        <RotateCcw className="w-5 h-5" aria-hidden />
      ) : (
        <span className="relative block w-5 h-5">
          <Circle className="w-5 h-5" aria-hidden />
          <Check className="absolute inset-1 w-3 h-3 opacity-0 group-hover:opacity-100" aria-hidden />
        </span>
      )}
    </button>
  );
}

export function EditButton({ item }: { item: EditableItem }) {
  const { openEdit } = useEditor();
  return (
    <button type="button" onClick={() => openEdit(item)} aria-label={`Edit ${item.title}`} title="Edit" className={`${ICON_BUTTON} shrink-0`}>
      <Pencil className="w-4 h-4" aria-hidden />
    </button>
  );
}

/** A calendar entry that opens the item. */
export function CalendarEntry({ item, className, children }: { item: EditableItem; className: string; children: React.ReactNode }) {
  const { openEdit } = useEditor();
  return (
    <button type="button" onClick={() => openEdit(item)} className={`w-full text-left hover:underline ${className}`}>
      {children}
    </button>
  );
}

// ─── Dialogs ────────────────────────────────────────────────────────────────

/** A native modal: the browser traps focus and closes it on Escape. */
function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto w-[calc(100%-2rem)] max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl p-5 text-slate-900 shadow-xl backdrop:bg-slate-900/50"
    >
      <h2 id={titleId} className="text-base font-bold mb-4">
        {title}
      </h2>
      {children}
    </dialog>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-xs font-semibold text-slate-700 mb-1">{label}</span>
      {children}
      {hint && <span className="block text-xs text-slate-500 mt-1">{hint}</span>}
    </label>
  );
}

interface FormState {
  title: string;
  notes: string;
  kind: EditableItem["kind"];
  status: EditableItem["status"];
  priority: EditableItem["priority"];
  area: string;
  estimate: string;
  surfaceOn: string;
  dueOn: string;
  goalId: string;
  repeats: boolean;
  every: string;
  unit: RepeatUnit;
  from: ItemRepeat["from"];
  links: ItemLink[];
}

function toForm({ item, title, goalId }: Editing): FormState {
  return {
    title,
    notes: item?.notes ?? "",
    kind: item?.kind ?? "todo",
    status: item?.status ?? "open",
    priority: item?.priority ?? "normal",
    area: item?.area ?? "",
    estimate: item?.estimateMinutes?.toString() ?? "",
    surfaceOn: item?.surfaceOn ?? "",
    dueOn: item?.dueOn ?? "",
    goalId: goalId ?? "",
    repeats: Boolean(item?.repeat),
    every: item?.repeat?.every.toString() ?? "1",
    unit: item?.repeat?.unit ?? "month",
    from: item?.repeat?.from ?? "completion",
    links: item?.links ?? [],
  };
}

function toFields(f: FormState): Record<string, unknown> {
  return {
    title: f.title.trim(),
    notes: f.notes,
    kind: f.kind,
    status: f.status,
    priority: f.priority,
    area: f.area.trim() || null,
    estimate_minutes: f.estimate ? Number(f.estimate) : null,
    surface_on: f.surfaceOn || null,
    due_on: f.dueOn || null,
    goal: f.kind === "goal" ? null : f.goalId || null,
    repeat: f.repeats ? { every: Number(f.every), unit: f.unit, from: f.from } : null,
    links: f.links.filter((l) => l.url.trim()).map((l) => ({ label: l.label.trim() || l.url.trim(), url: l.url.trim() })),
  };
}

/** Only what the user changed, so an agent's edits to other fields survive. */
function changedFields(before: FormState, after: FormState): Record<string, unknown> {
  const a = toFields(before);
  return Object.fromEntries(Object.entries(toFields(after)).filter(([key, v]) => JSON.stringify(v) !== JSON.stringify(a[key])));
}

function ItemDialog({ editing, onClose, onSaved }: { editing: Editing; onClose: () => void; onSaved: (text?: string) => void }) {
  const { item } = editing;
  const { goals, add } = useEditor();
  const [initial] = useState(() => toForm(editing));
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));
  const setLink = (i: number, link: ItemLink) => set("links", form.links.map((l, j) => (j === i ? link : l)));
  const goalChoices = goals.filter((g) => g.id !== item?.id);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    if (!item) {
      const problem = await add(toFields(form));
      setSaving(false);
      if (problem) setError(problem);
      else onSaved();
      return;
    }
    const changes = changedFields(initial, form);
    if (Object.keys(changes).length === 0) return onClose();
    try {
      await send("PATCH", `/api/v1/items/${item.id}`, {
        ...changes,
        ...("notes" in changes ? { loaded_at: item.updatedAt } : {}),
      });
      onSaved(changes.status === "dropped" ? `Dropped “${form.title.trim()}”. To get it back, look under Dropped in the list.` : "Saved.");
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <Dialog title={item ? "Edit item" : editing.goalId ? "Add a step" : "Add an item"} onClose={onClose}>
      <form onSubmit={save} className="space-y-4">
        <Field label="Title">
          <input type="text" required maxLength={300} value={form.title} onChange={(e) => set("title", e.target.value)} className={INPUT} autoFocus={!item} />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Start showing it on" hint="Hidden until this day. Move it later to snooze.">
            <input type="date" value={form.surfaceOn} max={form.dueOn || undefined} onChange={(e) => set("surfaceOn", e.target.value)} className={INPUT} />
          </Field>
          <Field label="Due by" hint="The last day to do it.">
            <input type="date" value={form.dueOn} min={form.surfaceOn || undefined} onChange={(e) => set("dueOn", e.target.value)} className={INPUT} />
          </Field>
          <Field label="Minutes it takes" hint="Used to match your free time.">
            <input type="number" inputMode="numeric" min={1} max={100000} step={1} value={form.estimate} onChange={(e) => set("estimate", e.target.value)} className={INPUT} />
          </Field>
          <Field label="Area" hint="Such as home, car, or health.">
            <input type="text" maxLength={40} value={form.area} onChange={(e) => set("area", e.target.value)} className={INPUT} />
          </Field>
          <Field label="Status">
            <select value={form.status} onChange={(e) => set("status", e.target.value as FormState["status"])} className={INPUT}>
              <option value="open">Not started</option>
              <option value="active">Working on it</option>
              {item && <option value="dropped">Dropped</option>}
              {item?.status === "done" && <option value="done">Finished</option>}
            </select>
          </Field>
          <Field label="Priority">
            <select value={form.priority} onChange={(e) => set("priority", e.target.value as FormState["priority"])} className={INPUT}>
              <option value="high">High</option>
              <option value="normal">Normal</option>
              <option value="low">Low</option>
            </select>
          </Field>
          <Field label="Type">
            <select value={form.kind} onChange={(e) => set("kind", e.target.value as FormState["kind"])} className={INPUT}>
              <option value="todo">To-do</option>
              <option value="goal">Goal with steps</option>
            </select>
          </Field>
          {form.kind === "todo" && (goalChoices.length > 0 || form.goalId) && (
            <Field label="Step of">
              <select value={form.goalId} onChange={(e) => set("goalId", e.target.value)} className={INPUT}>
                <option value="">No goal</option>
                {goalChoices.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>

        <fieldset className="space-y-2">
          <label className="inline-flex items-center gap-2 text-sm text-slate-900 py-1">
            <input type="checkbox" checked={form.repeats} onChange={(e) => set("repeats", e.target.checked)} className="w-4 h-4" />
            Repeats
          </label>
          {form.repeats && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              every
              <input
                type="number"
                aria-label="Repeat every how many"
                required
                min={1}
                max={1000}
                value={form.every}
                onChange={(e) => set("every", e.target.value)}
                className={`${INPUT} !w-20`}
              />
              <select aria-label="Repeat unit" value={form.unit} onChange={(e) => set("unit", e.target.value as RepeatUnit)} className={`${INPUT} !w-auto`}>
                <option value="day">days</option>
                <option value="week">weeks</option>
                <option value="month">months</option>
                <option value="year">years</option>
              </select>
              <select
                aria-label="Repeat counts from"
                value={form.from}
                onChange={(e) => set("from", e.target.value as ItemRepeat["from"])}
                className={`${INPUT} !w-auto`}
              >
                <option value="completion">after I finish it</option>
                <option value="due">on the same schedule</option>
              </select>
            </div>
          )}
        </fieldset>

        <Field label="Notes" hint="Markdown works here: ## headings, - lists, **bold**.">
          <textarea
            rows={(editing.item?.notes.length ?? 0) > 300 ? 16 : 5}
            maxLength={20000}
            value={form.notes}
            onChange={(e) => set("notes", e.target.value)}
            className={`${INPUT} resize-y`}
          />
        </Field>

        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold text-slate-700 mb-1">Links</legend>
          {form.links.map((link, i) => (
            <div key={i} className="flex gap-2">
              <input
                type="text"
                aria-label={`Link ${i + 1} name`}
                placeholder="Name"
                value={link.label}
                onChange={(e) => setLink(i, { ...link, label: e.target.value })}
                className={`${INPUT} !w-1/3`}
              />
              <input
                type="url"
                aria-label={`Link ${i + 1} address`}
                placeholder="https://…"
                required={link.label.trim() !== ""}
                value={link.url}
                onChange={(e) => setLink(i, { ...link, url: e.target.value })}
                className={INPUT}
              />
              <button type="button" aria-label={`Remove link ${i + 1}`} onClick={() => set("links", form.links.filter((_, j) => j !== i))} className={ICON_BUTTON}>
                <X className="w-4 h-4" aria-hidden />
              </button>
            </div>
          ))}
          <button type="button" onClick={() => set("links", [...form.links, { label: "", url: "" }])} className="text-sm text-indigo-700 hover:underline py-1">
            Add a link
          </button>
        </fieldset>

        {error && (
          <p role="alert" className="text-sm text-rose-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={SECONDARY}>
            Cancel
          </button>
          <button type="submit" disabled={saving} className={PRIMARY}>
            {saving ? "Saving…" : item ? "Save" : "Add"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Owner only: the KPP's name, what it's for, and the short name in its address. */
export function EditKppButton({ kpp }: { kpp: KppDetails }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", description: "", slug: "" });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const changes = Object.fromEntries(
      (["name", "description", "slug"] as const).filter((k) => form[k].trim() !== kpp[k]).map((k) => [k, form[k].trim()])
    );
    if (Object.keys(changes).length === 0) return setOpen(false);
    setSaving(true);
    setError(null);
    try {
      const { project } = await send<{ project: { ref: string } }>("PATCH", `/api/v1/projects/${kpp.id}`, changes);
      setOpen(false);
      if (project.ref !== kpp.ref) router.replace(`/${project.ref}`);
      else router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setForm({ name: kpp.name, description: kpp.description, slug: kpp.slug });
          setError(null);
          setOpen(true);
        }}
        aria-label="Edit this KPP's name and purpose"
        title="Edit name and purpose"
        className={ICON_BUTTON}
      >
        <Pencil className="w-4 h-4" aria-hidden />
      </button>
      {open && (
        <Dialog title="Edit KPP" onClose={() => setOpen(false)}>
          <form onSubmit={save} className="space-y-4">
            <Field label="Name">
              <input type="text" required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={INPUT} />
            </Field>
            <Field label="What's it for?" hint="Agents read this to pick the right KPP.">
              <textarea rows={3} maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={INPUT} />
            </Field>
            <Field label="Short name" hint={`Used in its address, ${kpp.ref}. Changing it breaks old links.`}>
              <input type="text" required maxLength={32} value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} className={`${INPUT} font-mono`} />
            </Field>
            {error && (
              <p role="alert" className="text-sm text-rose-700">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className={SECONDARY}>
                Cancel
              </button>
              <button type="submit" disabled={saving} className={PRIMARY}>
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
