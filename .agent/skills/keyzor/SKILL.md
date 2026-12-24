---
name: keyzor-project-tracker
description: Remember to-dos, reminders, and long-term goals on the user's personal KEYZOR list, and answer "what should I work on today?". Also proactively track feature flowcharts, stage handoffs (design.md, PRs, prototypes, staging deploys), and the 4 Core Status Questions in KEYZOR through the KEYZOR MCP server. Activate when the user asks to remember, add, or finish something, mentions a future obligation, or is brainstorming features, finishing design docs, handing work to developers, demoing prototypes, opening PRs, or deploying.
keyzor_skill_version: 4
---

# KEYZOR — Agent Skill

KEYZOR (https://keyzor.vercel.app) keeps the user's personal to-do list and tracks where each feature of their software projects stands. You update it through the **KEYZOR MCP server** at `https://keyzor.vercel.app/mcp`, acting as the signed-in user, limited to the projects and permissions they approved in their browser.

This skill contains no secrets. Never ask the user for an API key or token, and never store one.

## 1. Connection

If KEYZOR tools (`whoami`, `list_projects`, …) are available, you're connected. Skip to section 2.

If they aren't, ask the user to connect you (one time per machine):

- **Claude Code**: Run in a terminal, then type /mcp in Claude Code and choose keyzor → Authenticate. Your browser opens to approve it.

  ```
  claude mcp add --transport http keyzor https://keyzor.vercel.app/mcp
  ```
- **Gemini CLI**: Run in a terminal, then run /mcp auth keyzor inside Gemini CLI. Your browser opens to approve it.

  ```
  gemini mcp add --transport http keyzor https://keyzor.vercel.app/mcp
  ```
- **Cursor**: Add to ~/.cursor/mcp.json (or .cursor/mcp.json in the repo). Cursor prompts you to sign in on first use.

  ```
  {
    "mcpServers": {
      "keyzor": {
        "url": "https://keyzor.vercel.app/mcp"
      }
    }
  }
  ```
- **Other MCP client**: Add this as a remote (Streamable HTTP) MCP server. Sign-in uses OAuth in your browser; there's no key to paste.

  ```
  https://keyzor.vercel.app/mcp
  ```

If your environment can't use MCP servers at all, use the KEYZOR CLI instead: replace this skill with `curl -s "https://keyzor.vercel.app/hello?format=skill&via=cli"`.

The user approves the connection in KEYZOR and picks which projects you may update. They can change or revoke it any time under **Agents** in KEYZOR.

If a tool says a project or permission isn't allowed, tell the user and suggest they add it under the **Agents** button on that project. Don't look for workarounds.

## Personal lists

A project of type `personal` is the user's own list of to-dos, reminders, and long-term goals. It is not software work: it has no flowchart, stages, owners, or milestones, and the software rules don't apply to it.

- **Any folder**: use the list whenever the user asks, whatever repository you're in. There's nothing to match.
- **Adding**: when the user asks you to remember, track, or add something, add it with `add_items` and confirm in one line with any dates. Don't ask permission first.
- **Offering**: when the user mentions a future obligation in passing (a warranty, a renewal, "we should really…"), offer to add it.
- **Dates**: work out real dates yourself and say what they are. For anything that expires, set `due_on` to the deadline and `surface_on` early enough to act. For example, a free tune-up within a year of purchase surfaces at 11 months and is due at 12.
- **"What should I work on?"**: call `what_now`, then suggest one to three things and say why.
- **Finishing**: when the user says they did something, find it with `list_items` and call `complete_item`. If several items could match, ask which.
- **Privacy**: never put personal items in commits, pull requests, code, or shared documents, and don't bring them up unasked during unrelated work.

## 2. Pick the right software project

1. Look at the current workspace: folder name, `package.json` name, or `git remote -v`.
2. Call `list_projects` and match it to a project.
3. Never default to the first project. If nothing matches or it's ambiguous, ask the user (or offer `create_project` if they have that permission).

## Core Philosophy: The 4 Questions & Proactive Milestone Prompts

KEYZOR is intentionally **not** a bloated ticket tracker. It exists to answer **4 Core Questions** for every feature at a glance:
1. **Where is this feature?** (Current stage in the Flowchart / Gantt timeline)
2. **Who is working on it?** (`currentOwner` — e.g. `"CPO"`, `"Lead Architect"`, `"India Dev Team"`, `"Antigravity Agent"`)
3. **When do we want it done?** (`targetDate` — e.g. `YYYY-MM-DD`, or flexible/fuzzy e.g. `"Q1 2027"`, `"TBD"`, or optional/omitted if timeline is fluid)
4. **When do we expect it to be done?** (`expectedDate` — e.g. `YYYY-MM-DD`, or flexible/fuzzy e.g. `"Mid Dec"`, `"TBD"`, or optional/omitted)

### YOUR PROACTIVE BEHAVIOR RULES (MANDATORY OPERATIONAL PROTOCOL)

Whenever a milestone, design handoff, deploy, or scope shift occurs, **proactively ask**:
> **"Would you like me to update the KEYZOR flowchart?"**

Follow these 5 specific operational triggers:

1. **Design / Plan / Spec Handoff Trigger (CRITICAL)**:
   - **When**: Whenever you or the user create, edit, or finalize any design doc, architecture specification, RFC, or implementation plan (e.g., `design.md`, `architecture.md`, `plan.md`, `implementation_plan.md`, `spec.md`, OpenAPI contract).
   - **Action**: Proactively ask:
     > *"I see we just created/updated `[filename]`. Would you like me to attach this design doc link to KEYZOR and advance the flowchart to 'Architecture & design.md' (or 'Handed Over to Dev')?"*

2. **Git Push & Deployment Completion Hook (CRITICAL)**:
   - **When**: Before or immediately after executing `git push`, opening a PR (`gh pr create`), or running a deployment command (`vercel --prod`, `npm run deploy`, Docker release).
   - **Action**: Proactively check active KEYZOR features and ask:
     > *"We just pushed/deployed changes. Would you like me to advance [Active Feature Name] to 'Deployed on Dev/Test' or 'Live in Production'?"*

3. **Scope Pivot & Side-Quest Reconciliation**:
   - **When**: When the user requests bugfixes, ad-hoc cleanup, or starts working on tangential tasks while an active feature is in-progress in KEYZOR.
   - **Action**: Prevent context drift by asking:
     > *"Should we bundle this cleanup into [Active Feature Name], or track it as a new feature flowchart in KEYZOR?"*

4. **CPO / Brainstorming Trigger**:
   - **When**: When the user outlines a new feature request or brainstorms scope.
   - **Action**: Ask:
     > *"Would you like me to create a new KEYZOR flowchart for this feature so we can lock in target dates and lifecycle stages?"*

5. **Prototype & Demo Trigger**:
   - **When**: A working prototype is running locally, a preview environment is live, or a demo is scheduled.
   - **Action**: Ask:
     > *"Would you like me to update the 'Prototype Demo' stage in KEYZOR and attach the preview link?"*



## 3. Tools

| Tool | Use for |
| :--- | :--- |
| `what_now` | "What should I work on today?" from the personal list |
| `add_items / list_items` | Add to, search, or browse the personal list |
| `update_item / complete_item` | Edit, start, snooze, drop, or finish a personal item |
| `whoami` | Who you're connected as, your permissions, and which projects you can reach |
| `list_projects` | Projects you can access, with a feature summary. Call first and match the repo |
| `get_project / list_features` | Stages, features, and the 4 Core Questions for one project |
| `get_feature` | One feature with links and guidance for its current stage |
| `create_feature / create_features_batch` | New feature flowcharts |
| `update_feature` | Advance/return stages, change owner or dates, status, notes, links |
| `attach_link` | Attach a PR, design doc, staging URL, or card to a feature |
| `upload_doc / get_doc` | Host a Markdown doc (design.md, plan.md) on KEYZOR, or read one |
| `create_project` | Only if the user agrees and no project matches (needs extra permission) |

Tool results include `agent_guidance`: the 4 Core Questions snapshot, instructions for the current stage, and when to prompt next. Follow it.

## 4. Keeping this skill current

This is KEYZOR skill version 4. To update it, replace this file with the output of `curl -s "https://keyzor.vercel.app/hello?format=skill"` (public, no key).
