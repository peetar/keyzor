# KEYZOR — Personal Projects (KPPs)

**Status:** Phase 1 and web editing implemented on branch `personal-lists-phase1`; the rest of phase 2, and phase 3, not started · **Date:** 2026-12-23 · **Owner:** Peter Trice

## 1. What this is

A **KPP** (Keyzor personal project) is a second project type for everything that isn't software: to-dos, reminders, and long-term goals. Any of your agents, on any device, can add to it, check things off, and answer "what should I work on today?"

There are no stages, owners, Gantt charts, or schedule variance.

**The name.** KPP is used elsewhere (Key Performance Parameter in defense contracting, for example), but we found no to-do or project tool called that. Agents are told what it stands for, and say "Keyzor personal project" the first time it could be unclear.

**What it has to handle**

| You say | What happens |
| :--- | :--- |
| "We just bought Sam a bike. There's a free tune-up within a year." | An agent adds *Take Sam's bike in for its free tune-up*, hidden until 11 months from purchase and due the day the warranty ends. |
| "What should I work on today?" | An agent on any device returns a short list: what's due, what's in progress, and a few backlog ideas. |
| "I did the bike thing." | An agent finds the item and completes it. Every other device sees that on its next call. |
| "Someday I want to redo the garage." | It becomes a goal in the backlog, with steps added whenever you think of them. |
| "Remind me to change the oil some time this month." | Added with a window from today to the last day of the month. The agent confirms in one line. |
| "I have an hour free." | The agent asks for things that fit in 60 minutes and suggests one to three. |
| "Let's backlog this." | The agent saves where you left off and suggests one or two times to pick it up. |
| "Change the furnace filter every 3 months." | A repeating item that comes back 3 months after each time you do it. |

**Not in scope:** time tracking, assignments, subtasks deeper than one level, times of day (dates only), and Keyzor calling an LLM itself. Your agents do the thinking; Keyzor remembers.

## 2. Decision summary

| Decision | Choice | Why |
| :--- | :--- | :--- |
| Where it lives | A `type` on `projects`: `software` (default) or `kpp` | Reuses ownership, collaborators, agent grants, the activity log, and URLs. |
| How entries are stored | A new `items` table, not `features` | Every feature carries stages, an owner, and two dates, and loading one takes several queries. A to-do needs none of that. |
| How many | As many as you like, each with a purpose. `area` tags organize within one. | A story backlog and an errands list don't mix well. The purpose tells agents which to use. |
| Agent permissions | Reuse `features:read` / `features:write` | Connected devices need no new permission, only access to the list. |
| Choosing today's work | Keyzor returns a ranked shortlist; the agent applies judgment | Every device starts from the same answer, and the agent can still weigh "I only have 20 minutes". |
| Reminders | Items surface when an agent or the web page asks (phases 1–2); active nudges in phase 3 | See §8. This is the main limitation of the first version. |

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
| `estimate_minutes` | Roughly how long it takes. Agents always guess, so free time can be matched. |
| `surface_on` | Date. The first day it makes sense to do. Hidden until then; snoozing just moves it. |
| `due_on` | Date. The last day to do it. |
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
  "estimate_minutes": 60,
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

## 4. Names

Names used to be looked up across every user, so two people's `personal` could collide. Now they belong to the person who created them, as on GitHub.

| Thing | Full name | Short form |
| :--- | :--- | :--- |
| Project or KPP | `owner/project`, such as `alice/errands` | `errands` |
| Feature | `owner/project/feature` | `login` |

- **`owner`** is the creator's username, unique across Keyzor. The full name is also the web address.
- **Short forms** only find your own projects, then ones shared with you. If two shared projects match, the error lists their full names. They never reach a stranger's project.
- **Requesting access** needs the full name. A stranger's KPP can't be found by any name, so nobody can probe for one.
- **Slugs** are cut at a word boundary (32 characters for projects, 48 for features). A clash with your own gets `-2`, `-3`, and so on.
- **Renaming keeps the slug**, so links and agents keep working. The slug can be changed separately; old links to it then stop working.
- **Ids** (`proj_…`, `feat_…`) never change and work everywhere.
- **Existing projects** keep their current slugs, however long. Owners can shorten them.
- **Changing a username** changes full names. Old web links redirect if the project name is unambiguous for you; stored full names need updating.

## 5. Agent tools

`kpp` is optional when reading: without it, results cover every KPP the connection can reach, each item labeled. Adding with several KPPs returns an error listing each one's purpose, so the agent picks. The same list is in the instructions agents get when they connect. A KPP shared by someone else is listed there without its description, because that text isn't the user's.

| Tool | What it does |
| :--- | :--- |
| `kpp_what_now` | Answers "what should I work on?" and "I have an hour free". Optional filters: `area`, `minutes`. |
| `kpp_add` | Adds 1–50 items. |
| `kpp_list` | Searches or browses by view, area, text, goal, or date range (`from`, `to`). |
| `kpp_get` | Returns one item with its full notes, and a goal's steps. |
| `kpp_update` | Edits, starts, snoozes, drops, or reopens an item. `add_note` appends a dated line, so devices don't overwrite each other's notes. |
| `kpp_complete` | Marks an item done, or rolls a repeating one forward. |

**Long notes.** An item holds up to 20,000 characters of Markdown. Every tool except `kpp_get` shortens long notes to about 240 characters, under a different key (`notes_preview`), so an agent can't save a preview back over the full text.

There is no agent delete. "Dropped" hides an item and can be undone; nothing deletes an item permanently yet, except deleting the whole KPP.

### What `kpp_what_now` returns

1. **Needs attention**: all of it, overdue first, then by due date.
2. **In progress**: each active item, goals with their next open step. Anything untouched for 14 days is marked stale.
3. **Backlog picks**: up to 5, high priority first. Ties rotate daily, so the same five don't sit there forever.
4. **Coming up**: anything surfacing or due in the next 14 days.

With `minutes`, backlog picks that take longer are left out, and everything with an estimate is marked as fitting or not. A goal is judged by its next step. Items without an estimate stay, and overdue items are always shown.

The result tells the agent to suggest one to three things and say why, not read out the list.

### Several devices at once

- **Duplicates:** adding an item whose title matches an open one returns the existing item instead. Similar titles are added, but returned as possible duplicates for the agent to raise.
- **Completing twice:** completing a finished item is harmless. A repeating item already completed today isn't advanced again; the agent is told who completed it and when.
- **Edits:** only the fields sent are changed. Rolling a repeating item forward is a single conditional update, because the production database driver doesn't support interactive transactions.

### What agents are told

`KEYZOR_KPP_RULES_MD` in `src/lib/api/instructional-envelope.ts` is the single source, covering which KPP to use, each workflow, dates, and boundaries. It reaches agents three ways:

1. **On connecting** over MCP, alongside the user's KPPs and what each is for.
2. **The Keyzor skill**, for repositories, which also covers software projects.
3. **The KPP skill** (`/hello?format=skill&for=kpp`), a small one with no software rules. Installed at user level on a desktop, it's what makes an agent offer the KPP when work is put off.

Feature tools used on a KPP, and KPP tools used on a software project, return an error naming the right tool. `list_projects` gains `type`, and `create_project` accepts it.

The CLI can call every tool with `keyzor call`. Phase 2 adds shorter commands: `keyzor now`, `keyzor add "…"`, `keyzor done <item>`, `keyzor items`.

## 6. Web page

At `/owner/project`, rendered by `kpp-page.tsx` instead of the flowchart dashboard. It's designed for a phone first.

**Built:**

- **Add** by typing a title, or with every field from the button beside it. Goals have their own "Add a step".
- **Finish** with the circle, with Undo. Undo restores a repeating item's exact dates, and refuses if the item has changed since.
- **Edit** any field, start, snooze, or drop an item, from the list or the calendar. Finished and dropped items can be put back.
- **Notes** are formatted Markdown. Long ones show a one-line preview and open in place. Images appear as links, so opening notes doesn't contact other sites.
- **Rename the KPP** and change its purpose or short name (owner only).
- **A month calendar.** On phones, only the days that have something. Repeating items show their next date only.
- **Timezone** is saved from the browser on the first visit if no agent has set it.

Edits send only the fields that changed, so they don't undo an agent's work. If the notes changed while the form was open, saving new notes is refused rather than overwriting them.

**Not built:** the area filter shown below, history, counts on the home page, and permanent deletion.

```
Errands                               [Agents] [Share]
┌────────────────────────────────────────────────────┐
│ + Add something…                                   │
└────────────────────────────────────────────────────┘
 All   home   family   health

 NEEDS ATTENTION
 ○ Renew passport                    due in 5 days
 IN PROGRESS
 ○ Redo the garage                   2 of 6 · next: measure shelves
 BACKLOG
 ○ Fix the squeaky door              about 20 min
 ▸ Later (4)     ▸ Done (31)
```

- The home page shows KPPs as their own card style, with counts of what needs attention.
- "New project" asks for a type first.
- The page uses session-only item endpoints. Agents go through MCP or the CLI, so there's no second agent API to secure.

## 7. Privacy and access

- **Private by default.** New projects currently start with their public share link enabled and an invite code already created. KPPs get neither. They have no public share page at all; sharing means inviting a collaborator.
- **Each device must be given access.** Connections cover only the projects you picked, so open **Agents** on the new KPP and add each device. Connections set to "all current and future projects" get it automatically, and the creation screen will name them.
- **Phone and web agents should work, but are untested.** Anthropic's docs say Claude on the web, desktop, and phone identifies itself with a client metadata document when a server advertises support, which Keyzor does. Add Keyzor once as a custom connector, then approve it. OpenAI documents the same method for ChatGPT. Antigravity's live metadata document passes Keyzor's checks (2026-12-23), but a real sign-in hasn't been tried. New users start at `/start`: signing in creates their account, and the approval screen creates their first KPP.
- **Connections expire** after 90 days unused, and after a year regardless. The KPP itself is unaffected, but a device you rarely use will need reconnecting.

## 8. Reminders that reach you

In phases 1 and 2, Keyzor only speaks when asked. If no agent asks and nobody opens the page in November 2027, the bike is missed. Three ways to close that gap:

| Option | For | Against |
| :--- | :--- | :--- |
| **Private calendar feed** (recommended first) | Dated items appear in your phone's calendar. No new service. | Calendar apps refresh slowly, often hours. The URL is a secret and must be revocable. |
| **Weekly email digest** | Reaches you even if you ignore everything else. | Needs an email provider and a scheduled job. |
| **A scheduled agent** that runs `kpp_what_now` each morning | Works after phase 1 with no Keyzor changes. | Depends on that agent staying scheduled and connected. |

## 9. Delivery

Each phase is one PR. Merging to `main` deploys to production, and schema changes run there on startup, so every change only adds columns or tables.

| Phase | Contents | Done when |
| :--- | :--- | :--- |
| **1. Agents** | Owner-scoped names, schema, item service, five tools, agent guidelines and skill, type picker, read-only list and calendar | You add the bike from one computer and see it from another |
| **2. Web page** | Adding and editing, session endpoints, timezone capture (all built); home card counts, area filter, history, CLI commands | You can run your KPP from your phone's browser |
| **3. Nudges** | Whichever of §8 you choose | A dated item reaches you without anyone asking |

The first timezone Keyzor gets, from an agent or the browser, is saved. Until then it falls back to UTC.

**Tests:** view rules around date boundaries and timezones, repeat rollover (including Jan 31 plus one month), duplicate and double-complete handling, two users with the same slug, no share link on KPPs, and grants limited to other projects seeing nothing.

## 10. Open questions

**Decided 2026-12-23:** the recommended answer to all three.

1. **Reaching you:** is "surfaces when asked" enough to start, with a calendar feed in phase 3? *Recommended: yes.*
2. **Who uses it:** just you, or someone else in the household too? *Recommended: build for one, and invite a collaborator later. That already works, but there's no "whose job is this" field.*
3. **One list or several:** one list with areas? *First answered yes. Changed the same day: several KPPs, each with a purpose.*
