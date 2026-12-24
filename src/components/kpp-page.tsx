/**
 * The page for a KPP, a Keyzor personal project (docs/plans/KEYZOR_KPP_SPEC.md §6).
 * A server component; the editing controls are in kpp-editor.tsx.
 */
import React from "react";
import Link from "next/link";
import { CalendarClock, ChevronLeft, ChevronRight, ExternalLink, Flag, Home, Repeat } from "lucide-react";
import { AgentsButton } from "@/components/agents/agents-button";
import {
  CalendarEntry,
  EditButton,
  EditKppButton,
  FinishButton,
  KppEditor,
  QuickAdd,
  type EditableItem,
} from "@/components/kpp-editor";
import { LongNotes } from "@/components/long-notes";
import NotesMarkdown from "@/components/notes-markdown";
import { addDays, daysBetween, notesPreview, plainNotes } from "@/lib/items/rules";
import { getClock, getItems, getKpps, groupByView, withContext, type ItemInContext, type ItemRow } from "@/lib/services/item-service";

const DONE_SHOWN = 50;

function formatDate(date: string, today: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(date.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
  });
}

function dueLabel(dueOn: string, today: string): string {
  const days = daysBetween(today, dueOn);
  if (days < 0) return `${-days} day${days === -1 ? "" : "s"} overdue`;
  if (days === 0) return "due today";
  if (days === 1) return "due tomorrow";
  return days <= 14 ? `due in ${days} days` : `due ${formatDate(dueOn, today)}`;
}

function estimateLabel(minutes: number): string {
  if (minutes < 60) return `about ${minutes} min`;
  const hours = Math.round(minutes / 30) / 2;
  return `about ${hours} hour${hours === 1 ? "" : "s"}`;
}

function toEditable(item: ItemRow): EditableItem {
  const { id, title, notes, kind, status, priority, area, estimateMinutes, surfaceOn, dueOn, repeat, links } = item;
  return {
    id, title, notes, kind, status, priority, area, estimateMinutes, surfaceOn, dueOn, repeat, links,
    goalId: item.parentId,
    updatedAt: item.updatedAt.toISOString(),
  };
}

interface ListProps {
  entries: ItemInContext[];
  all: ItemInContext[];
  today: string;
}

/** Short notes show whole; long ones fold away. Finished items always fold, so research stays findable. */
function Notes({ item, closed }: { item: ItemRow; closed: boolean }) {
  if (!item.notes.trim()) return null;
  const long = notesPreview(item.notes) !== null || item.notes.split("\n").length > 6;
  if (!long && !closed) return <NotesMarkdown text={item.notes} compact />;
  // The opening paragraph, which agents are told to make a summary, or everything if it starts with a heading.
  const opening = item.notes.trim().split(/\n\s*\n/)[0];
  const plain = plainNotes(/^#/.test(opening) ? item.notes : opening);
  return <LongNotes title={item.title} preview={closed ? "" : notesPreview(plain, 160) ?? plain} text={item.notes} />;
}

function ItemRowView({ entry, all, today }: { entry: ItemInContext; all: ItemInContext[]; today: string }) {
  const { item, view, goal, progress } = entry;
  const closed = view === "done" || view === "dropped";
  const overdue = !closed && item.dueOn !== null && item.dueOn < today;
  const steps = item.kind === "goal" && !closed ? all.filter((c) => c.item.parentId === item.id && c.view !== "dropped") : null;
  const editable = toEditable(item);
  return (
    <li className="flex items-start gap-1 px-2 py-1.5">
      <FinishButton item={editable} />
      <div className="flex-1 min-w-0 py-1.5 space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
        <span className={`text-sm font-medium break-words min-w-0 ${closed ? "text-slate-500 line-through" : "text-slate-900"}`}>
          {item.priority === "high" && !closed && (
            <Flag className="inline w-3.5 h-3.5 mr-1.5 text-rose-600" aria-label="High priority" />
          )}
          {item.title}
        </span>
        <span className={`text-xs ${overdue ? "text-rose-700 font-semibold" : "text-slate-600"}`}>
          {closed
            ? item.lastCompletedAt && `by ${item.completedBy}`
            : view === "later" && item.surfaceOn
              ? `shows up ${formatDate(item.surfaceOn, today)}`
              : item.dueOn && dueLabel(item.dueOn, today)}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-500 empty:hidden">
        {goal && <span>step of {goal.title}</span>}
        {progress && progress.total > 0 && (
          <span>
            {progress.done} of {progress.total} steps done
            {progress.nextStep && ` · next: ${progress.nextStep.title}`}
          </span>
        )}
        {view === "later" && item.dueOn && <span>due {formatDate(item.dueOn, today)}</span>}
        {item.area && <span>{item.area}</span>}
        {item.estimateMinutes && <span>{estimateLabel(item.estimateMinutes)}</span>}
        {item.repeat && (
          <span className="inline-flex items-center gap-1">
            <Repeat className="w-3 h-3" aria-hidden />
            every {item.repeat.every === 1 ? "" : `${item.repeat.every} `}
            {item.repeat.unit}
            {item.repeat.every === 1 ? "" : "s"}
          </span>
        )}
        {item.links.map((l) => (
          <a
            key={l.url}
            href={l.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-indigo-700 hover:underline"
          >
            {l.label}
            <ExternalLink className="w-3 h-3" aria-hidden />
          </a>
        ))}
      </div>
      <Notes item={item} closed={closed} />
        {steps && (
          <details>
            <summary className="cursor-pointer text-xs text-indigo-700 py-1">{steps.length > 0 ? "Show steps" : "Add steps"}</summary>
            <div className="mt-1 space-y-2">
              {steps.length > 0 && <Rows entries={steps} all={all} today={today} />}
              <QuickAdd goalId={item.id} />
            </div>
          </details>
        )}
      </div>
      <EditButton item={editable} />
    </li>
  );
}

function Rows({ entries, all, today }: ListProps) {
  return (
    <ul className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
      {entries.map((e) => (
        <ItemRowView key={e.item.id} entry={e} all={all} today={today} />
      ))}
    </ul>
  );
}

function Section({ title, entries, all, today }: ListProps & { title: string }) {
  if (entries.length === 0) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-slate-700">
        {title} <span className="font-normal text-slate-500">{entries.length}</span>
      </h2>
      <Rows entries={entries} all={all} today={today} />
    </section>
  );
}

function Collapsed({ title, entries, all, today, limit }: ListProps & { title: string; limit?: number }) {
  if (entries.length === 0) return null;
  const shown = limit ? entries.slice(0, limit) : entries;
  return (
    <details className="space-y-2">
      <summary className="cursor-pointer text-sm font-semibold text-slate-700">
        {title} <span className="font-normal text-slate-500">{entries.length}</span>
      </summary>
      <Rows entries={shown} all={all} today={today} />
      {shown.length < entries.length && <p className="text-xs text-slate-500">Showing the latest {shown.length}.</p>}
    </details>
  );
}

type DayEntry = { entry: ItemInContext; kind: "due" | "starts" };

/** What lands on each day: due dates, and the first day of anything that surfaces later. */
function entriesByDay(contexts: ItemInContext[], first: string, last: string): Map<string, DayEntry[]> {
  const days = new Map<string, DayEntry[]>();
  const add = (day: string, e: DayEntry) => {
    if (day < first || day > last) return;
    days.set(day, [...(days.get(day) ?? []), e]);
  };
  for (const entry of contexts) {
    const { status, surfaceOn, dueOn } = entry.item;
    if (status !== "open" && status !== "active") continue;
    if (dueOn) add(dueOn, { entry, kind: "due" });
    if (surfaceOn && surfaceOn !== dueOn) add(surfaceOn, { entry, kind: "starts" });
  }
  return days;
}

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function Calendar({ contexts, today, month, path }: { contexts: ItemInContext[]; today: string; month: string; path: string }) {
  const first = `${month}-01`;
  const last = addDays(`${shiftMonth(month, 1)}-01`, -1);
  const byDay = entriesByDay(contexts, first, last);
  const count = Number(last.slice(8));
  const days = Array.from({ length: count }, (_, i) => addDays(first, i));
  const lead = new Date(`${first}T00:00:00Z`).getUTCDay();
  const heading = new Date(`${first}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
  const chip = ({ entry, kind }: DayEntry, day: string) => {
    const tone =
      kind === "starts" ? "bg-slate-100 text-slate-700" : day < today ? "bg-rose-100 text-rose-800" : "bg-indigo-100 text-indigo-800";
    return (
      <li key={`${entry.item.id}-${kind}`}>
        <CalendarEntry item={toEditable(entry.item)} className={`rounded px-1.5 py-0.5 text-xs break-words ${tone}`}>
          <span className="font-semibold">{kind === "due" ? "Due" : "From"}</span> {entry.item.title}
        </CalendarEntry>
      </li>
    );
  };
  const nav = "p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700";

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">{heading}</h2>
        <div className="flex items-center gap-1.5">
          {month !== today.slice(0, 7) && (
            <Link href={`${path}?view=calendar`} className="text-xs text-indigo-700 hover:underline mr-1">
              This month
            </Link>
          )}
          <Link href={`${path}?view=calendar&month=${shiftMonth(month, -1)}`} aria-label="Previous month" className={nav}>
            <ChevronLeft className="w-4 h-4" aria-hidden />
          </Link>
          <Link href={`${path}?view=calendar&month=${shiftMonth(month, 1)}`} aria-label="Next month" className={nav}>
            <ChevronRight className="w-4 h-4" aria-hidden />
          </Link>
        </div>
      </div>

      {/* Wide screens: a month grid. */}
      <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="grid grid-cols-7 border-b border-slate-200 text-xs font-semibold text-slate-600">
          {WEEKDAYS.map((d) => (
            <div key={d} className="px-2 py-1.5">{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-px bg-slate-200">
          {Array.from({ length: lead }, (_, i) => (
            <div key={`lead-${i}`} className="bg-slate-50" />
          ))}
          {days.map((day) => (
            <div key={day} className="bg-white min-h-24 min-w-0 p-1.5 space-y-1">
              <div className={`text-xs ${day === today ? "font-bold text-indigo-700" : "text-slate-600"}`}>
                {Number(day.slice(8))}
                {day === today && " · today"}
              </div>
              <ul className="space-y-1">{byDay.get(day)?.map((e) => chip(e, day))}</ul>
            </div>
          ))}
          {Array.from({ length: (7 - ((lead + count) % 7)) % 7 }, (_, i) => (
            <div key={`tail-${i}`} className="bg-slate-50" />
          ))}
        </div>
      </div>

      {/* Phones: only the days that have something. */}
      <ul className="md:hidden bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
        {days
          .filter((day) => byDay.has(day))
          .map((day) => (
            <li key={day} className="px-4 py-3 flex gap-3">
              <span className="w-14 shrink-0 text-xs font-semibold text-slate-700">{formatDate(day, today)}</span>
              <ul className="space-y-1 min-w-0">{byDay.get(day)!.map((e) => chip(e, day))}</ul>
            </li>
          ))}
        {byDay.size === 0 && <li className="px-4 py-3 text-sm text-slate-600">Nothing dated this month.</li>}
      </ul>
      <p className="text-xs text-slate-500">
        &ldquo;From&rdquo; is the first day an item comes up. Select one to edit it. Undated items are only on the list. Repeating items show their next date.
      </p>
    </section>
  );
}

export async function KppPage({
  project,
  userId,
  calendar = false,
  month: requestedMonth,
}: {
  project: { id: string; name: string; description: string; slug: string; ref: string };
  userId: string;
  calendar?: boolean;
  month?: string;
}) {
  const [items, clock, kpps] = await Promise.all([getItems(project.id), getClock(userId), getKpps(userId)]);
  const { today } = clock;
  const contexts = withContext(items, today);
  const views = groupByView(contexts);
  const path = `/${project.ref}`;
  const month = requestedMonth && /^20\d\d-(0[1-9]|1[0-2])$/.test(requestedMonth) ? requestedMonth : today.slice(0, 7);
  const others = kpps.filter((k) => k.id !== project.id);
  const isOwner = kpps.some((k) => k.id === project.id && k.isOwner);
  const goals = items
    .filter((i) => i.kind === "goal" && (i.status === "open" || i.status === "active"))
    .map((i) => ({ id: i.id, title: i.title }));
  const lists = { all: contexts, today };
  const width = calendar ? "max-w-5xl" : "max-w-2xl";
  const tab = (active: boolean) =>
    `px-3 py-1.5 rounded-lg text-xs font-semibold ${active ? "bg-indigo-50 text-indigo-700 border border-indigo-200" : "text-slate-600 hover:text-slate-900 border border-transparent"}`;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 py-3">
        <div className={`${width} mx-auto flex items-center justify-between gap-3`}>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold"
          >
            <Home className="w-3.5 h-3.5 text-indigo-600" aria-hidden />
            Home
          </Link>
          <AgentsButton project={{ id: project.id, name: project.name }} />
        </div>
      </header>

      <main className={`${width} mx-auto px-4 pt-6 pb-24 space-y-6`}>
        <KppEditor projectId={project.id} goals={goals} timezoneKnown={clock.timezoneKnown}>
        <div>
          <div className="flex items-center gap-1">
            <h1 className="text-xl font-bold break-words min-w-0">{project.name}</h1>
            {isOwner && (
              <EditKppButton
                kpp={{ id: project.id, name: project.name, description: project.description, slug: project.slug, ref: project.ref }}
              />
            )}
          </div>
          <p className="text-xs font-mono text-slate-500 break-all">KPP · {project.ref}</p>
          {project.description && <p className="text-sm text-slate-600 mt-1">{project.description}</p>}
          <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5">
            <CalendarClock className="w-3.5 h-3.5" aria-hidden />
            {formatDate(today, today)}
            {!clock.timezoneKnown && " (UTC)"}
          </p>
          {others.length > 0 && (
            <nav aria-label="Other KPPs" className="text-xs text-slate-500 mt-2 flex flex-wrap gap-x-3 gap-y-1">
              Also:
              {others.map((k) => (
                <Link key={k.id} href={`/${k.ref}`} className="text-indigo-700 hover:underline">
                  {k.name}
                </Link>
              ))}
            </nav>
          )}
        </div>

        <nav aria-label="View" className="flex gap-1.5">
          <Link href={path} aria-current={calendar ? undefined : "page"} className={tab(!calendar)}>
            List
          </Link>
          <Link href={`${path}?view=calendar`} aria-current={calendar ? "page" : undefined} className={tab(calendar)}>
            Calendar
          </Link>
        </nav>

        <QuickAdd />

        {calendar ? (
          <Calendar contexts={contexts} today={today} month={month} path={path} />
        ) : items.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-700 space-y-2">
            <p className="font-semibold text-slate-900">Nothing here yet</p>
            <p>
              Add something above, or use the Agents button to give your agents access to this KPP. Then tell one something like
              &ldquo;remind me to take Sam&rsquo;s bike in for its free tune-up in 11 months.&rdquo;
            </p>
          </div>
        ) : (
          <>
            <Section title="Needs attention" entries={views.attention} {...lists} />
            <Section title="In progress" entries={views.in_progress} {...lists} />
            <Section title="Backlog" entries={views.backlog} {...lists} />
            <Collapsed title="Later" entries={views.later} {...lists} />
            <Collapsed title="Done" entries={views.done} {...lists} limit={DONE_SHOWN} />
            <Collapsed title="Dropped" entries={views.dropped} {...lists} limit={DONE_SHOWN} />
          </>
        )}
        </KppEditor>
      </main>
    </div>
  );
}
