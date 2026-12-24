/**
 * Read-only page for a personal list (docs/plans/KEYZOR_PERSONAL_LISTS_SPEC.md §5, phase 1).
 * A server component: agents make the changes, and a reload shows them.
 */
import React from "react";
import Link from "next/link";
import { CalendarClock, ExternalLink, Flag, Home, Repeat } from "lucide-react";
import { AgentsButton } from "@/components/agents/agents-button";
import { daysBetween } from "@/lib/items/rules";
import { getClock, getItems, groupByView, withContext, type ItemInContext } from "@/lib/services/item-service";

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

const EFFORT_LABEL = { quick: "quick", hours: "a few hours", day_plus: "a day or more" } as const;

function ItemRowView({ entry, today }: { entry: ItemInContext; today: string }) {
  const { item, view, goal, progress } = entry;
  const closed = view === "done" || view === "dropped";
  const overdue = !closed && item.dueOn !== null && item.dueOn < today;
  return (
    <li className="px-4 py-3 space-y-1">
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
        {item.effort && <span>{EFFORT_LABEL[item.effort]}</span>}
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
      {item.notes && !closed && <p className="text-xs text-slate-600 whitespace-pre-wrap break-words">{item.notes}</p>}
    </li>
  );
}

function Rows({ entries, today }: { entries: ItemInContext[]; today: string }) {
  return (
    <ul className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
      {entries.map((e) => (
        <ItemRowView key={e.item.id} entry={e} today={today} />
      ))}
    </ul>
  );
}

function Section({ title, entries, today }: { title: string; entries: ItemInContext[]; today: string }) {
  if (entries.length === 0) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-slate-700">
        {title} <span className="font-normal text-slate-500">{entries.length}</span>
      </h2>
      <Rows entries={entries} today={today} />
    </section>
  );
}

function Collapsed({ title, entries, today, limit }: { title: string; entries: ItemInContext[]; today: string; limit?: number }) {
  if (entries.length === 0) return null;
  const shown = limit ? entries.slice(0, limit) : entries;
  return (
    <details className="space-y-2">
      <summary className="cursor-pointer text-sm font-semibold text-slate-700">
        {title} <span className="font-normal text-slate-500">{entries.length}</span>
      </summary>
      <Rows entries={shown} today={today} />
      {shown.length < entries.length && <p className="text-xs text-slate-500">Showing the latest {shown.length}.</p>}
    </details>
  );
}

export async function PersonalList({
  project,
  userId,
}: {
  project: { id: string; name: string; description: string };
  userId: string;
}) {
  const [items, clock] = await Promise.all([getItems(project.id), getClock(userId)]);
  const { today } = clock;
  const views = groupByView(withContext(items, today));

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 py-3">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-3">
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

      <main className="max-w-2xl mx-auto px-4 py-6 space-y-6">
        <div>
          <h1 className="text-xl font-bold break-words">{project.name}</h1>
          {project.description && <p className="text-sm text-slate-600 mt-1">{project.description}</p>}
          <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5">
            <CalendarClock className="w-3.5 h-3.5" aria-hidden />
            {formatDate(today, today)}
            {!clock.timezoneKnown && " (UTC, until an agent tells KEYZOR your timezone)"}
          </p>
        </div>

        {items.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-700 space-y-2">
            <p className="font-semibold text-slate-900">Nothing here yet</p>
            <p>
              Use the Agents button to give each of your agents access to this list. Then tell one something like
              &ldquo;remind me to take Sam&rsquo;s bike in for its free tune-up in 11 months.&rdquo;
            </p>
          </div>
        ) : (
          <>
            <Section title="Needs attention" entries={views.attention} today={today} />
            <Section title="In progress" entries={views.in_progress} today={today} />
            <Section title="Backlog" entries={views.backlog} today={today} />
            <Collapsed title="Later" entries={views.later} today={today} />
            <Collapsed title="Done" entries={views.done} today={today} limit={DONE_SHOWN} />
          </>
        )}
      </main>
    </div>
  );
}
