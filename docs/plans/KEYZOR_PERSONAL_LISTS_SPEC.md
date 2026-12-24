# KEYZOR — Personal Lists

**Status:** Phase 1 implemented on branch `personal-lists-phase1`; phases 2–3 not started · **Date:** 2026-12-23 · **Owner:** Peter Trice

## 1. What this is

A second project type for everything that isn't software: to-dos, reminders, and long-term goals. Any of your agents, on any device, can add to it, check things off, and answer "what should I work on today?"

There are no stages, owners, Gantt charts, or schedule variance.

**What it has to handle**

| You say | What happens |
| :--- | :--- |
| "We just bought Sam a bike. There's a free tune-up within a year." | An agent adds *Take Sam's bike in for its free tune-up*, hidden until 11 months from purchase and due the day the warranty ends. |
| "What should I work on today?" | An agent on any device returns a short list: what's due, what's in progress, and a few backlog ideas. |
| "I did the bike thing." | An agent finds the item and completes it. Every other device sees that on its next call. |
| "Someday I want to redo the garage." | It becomes a goal in the backlog, with steps added whenever you think of them. |
| "Change the furnace filter every 3 months." | A repeating item that comes back 3 months after each time you do it. |

**Not in scope:** time tracking, assignments, subtasks deeper than one level, times of day (dates only), and Keyzor calling an LLM itself. Your agents do the thinking; Keyzor remembers.

## 2. Decision summary

| Decision | Choice | Why |
| :--- | :--- | :--- |
| Where it lives | A `type` on `projects`: `software` (default) or `personal` | Reuses ownership, collaborators, agent grants, the activity log, and URLs. |
| How entries are stored | A new `items` table, not `features` | Every feature carries stages, an owner, and two dates, and loading one takes several queries. A to-do needs none of that. |
| How many lists | One list, organized by `area` ("home", "family", "health") | Agents never have to ask which list. More than one is still allowed. |
| Agent permissions | Reuse `features:read` / `features:write` | Connected devices need no new permission, only access to the list. |
| Choosing today's work | Keyzor returns a ranked shortlist; the agent applies judgment | Every device starts from the same answer, and the agent can still weigh "I only have 20 minutes". |
| Reminders | Items surface when an agent or the web page asks (phases 1–2); active nudges in phase 3 | See §7. This is the main limitation of the first version. |

## 3. Data model

### Changes to existing tables

- `projects.type TEXT NOT NULL DEFAULT 'software'`. Set at creation and never changed.
- `users.timezone TEXT`. An IANA name captured from the browser. "Today" is currently computed in UTC, which would make items due a day early on US evenings.
- `activity_logs.item_id TEXT`, referencing `items`, so history shows which device did what.

### New table: `items`

| Column | Meaning |
| :--- | :--- |
| `id`, `project_id` | `item_…`, and the list it belongs to |
| `kind` | `todo` or `goal`. A goal is a long-running project that can have steps. |
| `parent_id` | For a step: the goal it belongs to. One level only. |
| `title`, `notes` | Notes are Markdown |
| `status` | `open` (backlog), `active` (working on it), `done`, `dropped` |
| `priority` | `low`, `normal` (default), `high` |
| `area` | Optional free-text tag, lowercased |
| `effort` | Optional: `quick` (under 30 minutes), `hours`, `day_plus` |
| `surface_on` | Date. Stay out of the way until then. Snoozing just moves this. |
| `due_on` | Date. A real deadline. |
| `repeat` | JSON: `{ every, unit: day\|week\|month\|year, from: "due"\|"completion" }` |
| `links` | JSON list of `{ label, url }`, such as a receipt or booking page |
| `last_completed_at`, `completed_by` | Used by repeating items and the Done view |
| `created_by`, `created_at`, `updated_at` | |

There is no separate "reminder" kind: a reminder is a to-do with a `surface_on` date. Dates must be real `YYYY-MM-DD` values. The agent turns "11 months from now" into a date, and fuzzy text like "Q1" is rejected because it can't trigger anything.

**The bike**, assuming it was bought today:

```json
{
  "title": "Take Sam's bike in for its free tune-up",
  "notes": "Free tune-up is covered by the 1-year warranty.",
  "area": "family",
  "effort": "hours",
  "surface_on": "2027-11-23",
  "due_on": "2027-12-23"
}
```

### Views are computed, not stored

| View | Rule |
| :--- | :--- |
| **Needs attention** | Due within 7 days, overdue, or `surface_on` has arrived |
| **In progress** | `active` |
| **Backlog** | Any other `open` item, including one due more than 7 days out. Steps of a live goal are listed under that goal instead. |
| **Later** | `surface_on` is in the future |
| **Done** | `done`, newest first |

An item appears in the first view it matches, except that a future `surface_on` always means **Later**, unless the item is due within 7 days.

## 4. Agent tools

Five new MCP tools. `list` is optional on all of them: with one personal list available, it's used automatically. With several, the error names them.

| Tool | What it does |
| :--- | :--- |
| `what_now` | Answers "what should I work on today?" Optional filters: `area`, `max_effort`. |
| `add_items` | Adds 1–50 items. |
| `list_items` | Searches or browses by view, area, text, or goal. |
| `update_item` | Edits, starts, snoozes, drops, or reopens an item. `add_note` appends a dated line, so devices don't overwrite each other's notes. |
| `complete_item` | Marks an item done, or rolls a repeating one forward. |

There is no agent delete. "Dropped" hides an item and can be undone; permanent deletion is only in the web app.

### What `what_now` returns

1. **Needs attention**: all of it, overdue first, then by due date.
2. **In progress**: each active item, goals with their next open step. Anything untouched for 14 days is marked stale.
3. **Backlog picks**: up to 5, high priority first. Ties rotate daily, so the same five don't sit there forever.
4. **Coming up**: anything surfacing or due in the next 14 days.

The result tells the agent to suggest one to three things and say why, not read out the list.

### Several devices at once

- **Duplicates:** adding an item whose title matches an open one returns the existing item instead. Similar titles are added, but returned as possible duplicates for the agent to raise.
- **Completing twice:** completing a finished item is harmless. A repeating item already completed today isn't advanced again; the agent is told who completed it and when.
- **Edits:** only the fields sent are changed. Rolling a repeating item forward is a single conditional update, because the production database driver doesn't support interactive transactions.

### What agents are told

The current server instructions assume software: match the repository, offer flowchart updates after a push. They'll be split by project type. For personal lists:

- When asked to remember or add something, add it, then confirm in one line with any dates. Don't ask permission first.
- When the user mentions a future obligation in passing (a warranty, a renewal, "we should really…"), offer to add it.
- Work out dates yourself and state them. For anything with an expiry, set `surface_on` early enough to act.
- These tools work from any folder; ignore the repository-matching rule.
- Never put personal items in commits, PRs, code, or shared documents.

Feature tools used on a personal list, and item tools used on a software project, return an error naming the right tool. `list_projects` gains `type`, and `create_project` accepts it.

The CLI gets matching commands: `keyzor now`, `keyzor add "…"`, `keyzor done <item>`, `keyzor items`.

## 5. Web page

The same URL pattern (`/you/personal`), rendering a new `personal-list.tsx` instead of the flowchart dashboard. It's designed for a phone first.

```
Personal                              [Agents] [Share]
┌────────────────────────────────────────────────────┐
│ + Add something…                                   │
└────────────────────────────────────────────────────┘
 All   home   family   health

 NEEDS ATTENTION
 ○ Renew passport                    due in 5 days
 IN PROGRESS
 ○ Redo the garage                   2 of 6 · next: measure shelves
 BACKLOG
 ○ Fix the squeaky door              quick
 ▸ Later (4)     ▸ Done (31)
```

- Tap the circle to complete, with undo. Tap a row to edit, snooze, or see its history, including which agent changed it.
- The home page shows personal lists as their own card style, with counts of what needs attention.
- "New project" asks for a type first.
- The page uses new session-only item endpoints. Agents go through MCP or the CLI, so there's no second agent API to secure.

## 6. Privacy and access

- **Private by default.** New projects currently start with their public share link enabled and an invite code already created. Personal lists get neither. They have no public share page at all; sharing means inviting a collaborator.
- **Each device must be given access.** Connections cover only the projects you picked, so open **Agents** on the new list and add each device. Connections set to "all current and future projects" get it automatically, and the creation screen will name them.
- **Existing bug to fix first.** `getProjectPermission` looks a slug up across all users and takes the first match. If two people each have a list called `personal`, one of them is told access is denied to their own. It should prefer projects the caller owns or belongs to. This matters far more once everyone has a list named "personal".
- **Phone and web agents are unproven.** Self-registered clients may only redirect to the same computer. Hosted apps, such as Claude on a phone, must identify themselves with a client metadata document. Keyzor supports that, but it needs testing with the apps you use before we count on it.
- **Connections expire** after 90 days unused, and after a year regardless. The list itself is unaffected, but a device you rarely use will need reconnecting.

## 7. Reminders that reach you

In phases 1 and 2, Keyzor only speaks when asked. If no agent asks and nobody opens the page in November 2027, the bike is missed. Three ways to close that gap:

| Option | For | Against |
| :--- | :--- | :--- |
| **Private calendar feed** (recommended first) | Dated items appear in your phone's calendar. No new service. | Calendar apps refresh slowly, often hours. The URL is a secret and must be revocable. |
| **Weekly email digest** | Reaches you even if you ignore everything else. | Needs an email provider and a scheduled job. |
| **A scheduled agent** that runs `what_now` each morning | Works after phase 1 with no Keyzor changes. | Depends on that agent staying scheduled and connected. |

## 8. Delivery

Each phase is one PR. Merging to `main` deploys to production, and schema changes run there on startup, so every change only adds columns or tables.

| Phase | Contents | Done when |
| :--- | :--- | :--- |
| **1. Agents** | Slug fix, schema, item service, five tools, split instructions, type picker, plain read-only page | You add the bike from one computer and see it from another |
| **2. Web page** | Full list page, home card, session endpoints, timezone capture, CLI commands | You can run the list from your phone's browser |
| **3. Nudges** | Whichever of §7 you choose | A dated item reaches you without anyone asking |

Until phase 2 captures it from the browser, phase 1 uses a timezone passed by the agent, and saves the first one it gets. Until then it falls back to UTC.

**Tests:** view rules around date boundaries and timezones, repeat rollover (including Jan 31 plus one month), duplicate and double-complete handling, two users with the same slug, no share link on personal lists, and grants limited to other projects seeing nothing.

## 9. Open questions

**Decided 2026-12-23:** the recommended answer to all three.

1. **Reaching you:** is "surfaces when asked" enough to start, with a calendar feed in phase 3? *Recommended: yes.*
2. **Who uses it:** just you, or someone else in the household too? *Recommended: build for one, and invite a collaborator later. That already works, but there's no "whose job is this" field.*
3. **One list or several:** one list with areas? *Recommended: yes.*
