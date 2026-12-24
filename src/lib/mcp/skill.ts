/**
 * The public, secret-free KEYZOR skill. Agents use the MCP server; this file
 * only teaches when to use it. Served by GET /hello?format=skill.
 */
import { KEYZOR_BEHAVIOR_RULES_MD, KEYZOR_KPP_RULES_MD } from "@/lib/api/instructional-envelope";
import { KEYZOR_SKILL_VERSION } from "@/lib/api/skill-version";
import { buildAgentSetupSnippets, buildCliLoginCommand, getMcpUrl } from "@/lib/mcp/setup";

const TOOL_LIST = [
  ["kpp_what_now", "\"What should I work on?\" or \"I have an hour free\", from the user's KPPs"],
  ["kpp_add / kpp_list", "Add to, search, or browse a KPP"],
  ["kpp_update / kpp_complete", "Edit, start, snooze, drop, or finish a KPP item"],
  ["whoami", "Who you're connected as, your permissions, and which projects you can reach"],
  ["list_projects", "Projects you can access, with a feature summary. Call first and match the repo"],
  ["get_project / list_features", "Stages, features, and the 4 Core Questions for one project"],
  ["get_feature", "One feature with links and guidance for its current stage"],
  ["create_feature / create_features_batch", "New feature flowcharts"],
  ["update_feature", "Advance/return stages, change owner or dates, status, notes, links"],
  ["attach_link", "Attach a PR, design doc, staging URL, or card to a feature"],
  ["upload_doc / get_doc", "Host a Markdown doc (design.md, plan.md) on KEYZOR, or read one"],
  ["create_project", "Only if the user agrees and no project matches (needs extra permission)"],
];

const KPP_CLI_COMMANDS = [
  [`npx @keyzor/cli call kpp_what_now --json '{"minutes":60}'`, "\"I have an hour free, what can I work on?\""],
  [`npx @keyzor/cli call kpp_add --json '{"items":[{"title":"…","surface_on":"YYYY-MM-DD","due_on":"YYYY-MM-DD","estimate_minutes":30}]}'`, "Add to a KPP"],
  [`npx @keyzor/cli call kpp_list --json '{"text":"…"}'`, "Search or browse KPPs"],
  [`npx @keyzor/cli call kpp_get --json '{"item":"item_…"}'`, "Read one item's full notes"],
  [`npx @keyzor/cli call kpp_update --json '{"item":"item_…","surface_on":"YYYY-MM-DD"}'`, "Edit, start, snooze, or drop an item"],
  [`npx @keyzor/cli call kpp_complete --json '{"item":"item_…"}'`, "Finish an item"],
];

const CLI_COMMANDS = [
  ...KPP_CLI_COMMANDS,
  ["npx @keyzor/cli whoami", "Who you're connected as, your permissions, and which projects you can reach"],
  ["npx @keyzor/cli project list", "Projects you can access, with a feature summary. Run first and match the repo"],
  ["npx @keyzor/cli feature list --project <p>", "Features in one project with the 4 Core Questions"],
  ["npx @keyzor/cli feature get <feature>", "One feature with links and guidance for its current stage"],
  ['npx @keyzor/cli feature create --project <p> --title "…" [--owner … --target-date …]', "New feature flowchart"],
  ["npx @keyzor/cli feature advance|return|complete <feature> [--notes …]", "Move a feature between stages"],
  ["npx @keyzor/cli feature update <feature> [--stage … --owner … --expected-date … --status …]", "Change owner, dates, stage, status"],
  ["npx @keyzor/cli link attach <feature> --label … --url … [--type pr|design_doc|staging]", "Attach a PR, design doc, or staging URL"],
  ["npx @keyzor/cli doc attach ./design.md --feature <feature>", "Host a Markdown doc on KEYZOR and attach it"],
  ["npx @keyzor/cli doc get <doc-id>", "Read a hosted doc"],
  ["npx @keyzor/cli project create <name>", "Only if the user agrees and no project matches (needs extra permission)"],
  ["npx @keyzor/cli call <tool> --json '{…}'", "Call any KEYZOR tool directly (see `npx @keyzor/cli tools`)"],
];

/** Skill variant for agents that can't use MCP: same rules, executed through the keyzor CLI. */
export function generateCliSkillMarkdown(baseUrl: string): string {
  const login = buildCliLoginCommand(baseUrl);
  return `---
name: keyzor-project-tracker
description: Remember to-dos, reminders, and long-term goals on the user's KPP (Keyzor personal project), and answer "what should I work on today?". Also proactively track feature flowcharts, stage handoffs (design.md, PRs, prototypes, staging deploys), and the 4 Core Status Questions in KEYZOR through the keyzor CLI. Activate when the user asks to remember, add, or finish something, mentions a future obligation, or is brainstorming features, finishing design docs, handing work to developers, demoing prototypes, opening PRs, or deploying.
keyzor_skill_version: ${KEYZOR_SKILL_VERSION}
---

# KEYZOR — Agent Skill (CLI)

KEYZOR (${baseUrl}) keeps the user's personal projects (KPPs) and tracks where each feature of their software projects stands. You update it with the **keyzor CLI** (\`npx @keyzor/cli …\`), acting as the signed-in user, limited to the projects and permissions they approved in their browser. If you can use MCP servers, prefer the MCP skill: \`curl -s "${baseUrl}/hello?format=skill"\`.

This skill contains no secrets. Never ask the user for an API key or token.

## 1. Connection

Run \`npx @keyzor/cli whoami\`. If it prints your user and permissions, you're connected. Skip to section 2.

If it reports \`not_logged_in\`, ask the user to run this in their own terminal (one time per machine):

\`\`\`
${login}
\`\`\`

It shows a code and opens their browser, where they confirm the code and choose which projects you may update. They can change or revoke it any time under **Agents** in KEYZOR.

**Never read, print, copy, or edit the CLI's credentials file** (\`%APPDATA%\\keyzor\\credentials.json\` or \`~/.config/keyzor/credentials.json\`). The CLI attaches the token itself.

If a command says a project or permission isn't allowed, tell the user and suggest they add it under the **Agents** button on that project. Don't look for workarounds.

${KEYZOR_KPP_RULES_MD}
## 2. Pick the right software project

1. Look at the current workspace: folder name, \`package.json\` name, or \`git remote -v\`.
2. Run \`npx @keyzor/cli project list\` and match it to a project.
3. Never default to the first project. If nothing matches or it's ambiguous, ask the user.

${KEYZOR_BEHAVIOR_RULES_MD}

## 3. Commands

Output is JSON on stdout; errors exit non-zero with \`{"error": …, "message": …}\`.

| Command | Use for |
| :--- | :--- |
${CLI_COMMANDS.map(([c, d]) => `| \`${c}\` | ${d} |`).join("\n")}

Results include \`agent_guidance\`: the 4 Core Questions snapshot, instructions for the current stage, and when to prompt next. Follow it.

## 4. Keeping this skill current

This is KEYZOR skill version ${KEYZOR_SKILL_VERSION} (CLI). To update it, replace this file with the output of \`curl -s "${baseUrl}/hello?format=skill&via=cli"\` (public, no key).
`;
}

export function generateMcpSkillMarkdown(baseUrl: string): string {
  const snippets = buildAgentSetupSnippets(baseUrl).filter((s) => s.id !== "cli");
  const setup = snippets
    .map((s) => `- **${s.label}**: ${s.hint}\n\n  \`\`\`\n  ${s.snippet.split("\n").join("\n  ")}\n  \`\`\``)
    .join("\n");

  return `---
name: keyzor-project-tracker
description: Remember to-dos, reminders, and long-term goals on the user's KPP (Keyzor personal project), and answer "what should I work on today?". Also proactively track feature flowcharts, stage handoffs (design.md, PRs, prototypes, staging deploys), and the 4 Core Status Questions in KEYZOR through the KEYZOR MCP server. Activate when the user asks to remember, add, or finish something, mentions a future obligation, or is brainstorming features, finishing design docs, handing work to developers, demoing prototypes, opening PRs, or deploying.
keyzor_skill_version: ${KEYZOR_SKILL_VERSION}
---

# KEYZOR — Agent Skill

KEYZOR (${baseUrl}) keeps the user's personal projects (KPPs) and tracks where each feature of their software projects stands. You update it through the **KEYZOR MCP server** at \`${getMcpUrl(baseUrl)}\`, acting as the signed-in user, limited to the projects and permissions they approved in their browser.

This skill contains no secrets. Never ask the user for an API key or token, and never store one.

## 1. Connection

If KEYZOR tools (\`whoami\`, \`list_projects\`, …) are available, you're connected. Skip to section 2.

If they aren't, ask the user to connect you (one time per machine):

${setup}

If your environment can't use MCP servers at all, use the KEYZOR CLI instead: replace this skill with \`curl -s "${baseUrl}/hello?format=skill&via=cli"\`.

The user approves the connection in KEYZOR and picks which projects you may update. They can change or revoke it any time under **Agents** in KEYZOR.

If a tool says a project or permission isn't allowed, tell the user and suggest they add it under the **Agents** button on that project. Don't look for workarounds.

${KEYZOR_KPP_RULES_MD}
## 2. Pick the right software project

1. Look at the current workspace: folder name, \`package.json\` name, or \`git remote -v\`.
2. Call \`list_projects\` and match it to a project.
3. Never default to the first project. If nothing matches or it's ambiguous, ask the user (or offer \`create_project\` if they have that permission).

${KEYZOR_BEHAVIOR_RULES_MD}

## 3. Tools

| Tool | Use for |
| :--- | :--- |
${TOOL_LIST.map(([t, d]) => `| \`${t}\` | ${d} |`).join("\n")}

Tool results include \`agent_guidance\`: the 4 Core Questions snapshot, instructions for the current stage, and when to prompt next. Follow it.

## 4. Keeping this skill current

This is KEYZOR skill version ${KEYZOR_SKILL_VERSION}. To update it, replace this file with the output of \`curl -s "${baseUrl}/hello?format=skill"\` (public, no key).
`;
}

/**
 * A small skill for personal use only: no software-project rules. Meant for
 * assistants, and as a user-level skill that catches work being put off.
 */
export function generateKppSkillMarkdown(baseUrl: string): string {
  const setup = buildAgentSetupSnippets(baseUrl)
    .map((s) => `- **${s.label}**: ${s.hint}\n\n  \`\`\`\n  ${s.snippet.split("\n").join("\n  ")}\n  \`\`\``)
    .join("\n");
  return `---
name: kpp
description: The user's KPP (Keyzor personal project), a to-do list, backlog, and calendar shared by all their agents and devices. Use when they say "remind me", "add to my KPP", "put it on my backlog", or "don't let me forget"; when they put work off or stop with something unfinished; when they ask what to work on or say they have free time; and when they finish something that might be on it.
keyzor_skill_version: ${KEYZOR_SKILL_VERSION}
---

# KPP

${KEYZOR_KPP_RULES_MD}
## Connecting

If tools named \`kpp_…\` are available, you're connected. If not, show the user the option for the app they're using. They approve it once per app in their browser and choose which KPPs it can use. If they're new to KEYZOR, signing in with Google or GitHub there creates their account; tell them to leave "Create a personal project for me" ticked. The same steps are at ${baseUrl}/start. This skill contains no secrets: never ask for a key or password.

${setup}

If a tool says a KPP isn't allowed, ask the user to open it in KEYZOR, click **Agents**, and add you.

Without MCP, use the CLI:

| Command | Use for |
| :--- | :--- |
${KPP_CLI_COMMANDS.map(([c, d]) => `| \`${c}\` | ${d} |`).join("\n")}

## Keeping this skill current

Version ${KEYZOR_SKILL_VERSION}. To update it, replace this file with the output of \`curl -s "${baseUrl}/hello?format=skill&for=kpp"\` (public, no key).
`;
}
