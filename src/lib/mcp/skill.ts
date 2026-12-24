/**
 * The public, secret-free KEYZOR skill. Agents use the MCP server; this file
 * only teaches when to use it. Served by GET /hello?format=skill.
 */
import { KEYZOR_BEHAVIOR_RULES_MD, KEYZOR_PERSONAL_RULES_MD } from "@/lib/api/instructional-envelope";
import { KEYZOR_SKILL_VERSION } from "@/lib/api/skill-version";
import { buildAgentSetupSnippets, buildCliLoginCommand, getMcpUrl } from "@/lib/mcp/setup";

const TOOL_LIST = [
  ["what_now", "\"What should I work on today?\" from the personal list"],
  ["add_items / list_items", "Add to, search, or browse the personal list"],
  ["update_item / complete_item", "Edit, start, snooze, drop, or finish a personal item"],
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

const CLI_COMMANDS = [
  ["npx @keyzor/cli call what_now", "\"What should I work on today?\" from the personal list"],
  [`npx @keyzor/cli call add_items --json '{"items":[{"title":"…","surface_on":"YYYY-MM-DD"}]}'`, "Add to the personal list"],
  [`npx @keyzor/cli call list_items --json '{"text":"…"}'`, "Search or browse the personal list"],
  [`npx @keyzor/cli call update_item --json '{"item":"item_…","status":"active"}'`, "Edit, start, snooze, or drop a personal item"],
  [`npx @keyzor/cli call complete_item --json '{"item":"item_…"}'`, "Finish a personal item"],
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
description: Remember to-dos, reminders, and long-term goals on the user's personal KEYZOR list, and answer "what should I work on today?". Also proactively track feature flowcharts, stage handoffs (design.md, PRs, prototypes, staging deploys), and the 4 Core Status Questions in KEYZOR through the keyzor CLI. Activate when the user asks to remember, add, or finish something, mentions a future obligation, or is brainstorming features, finishing design docs, handing work to developers, demoing prototypes, opening PRs, or deploying.
keyzor_skill_version: ${KEYZOR_SKILL_VERSION}
---

# KEYZOR — Agent Skill (CLI)

KEYZOR (${baseUrl}) keeps the user's personal to-do list and tracks where each feature of their software projects stands. You update it with the **keyzor CLI** (\`npx @keyzor/cli …\`), acting as the signed-in user, limited to the projects and permissions they approved in their browser. If you can use MCP servers, prefer the MCP skill: \`curl -s "${baseUrl}/hello?format=skill"\`.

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

${KEYZOR_PERSONAL_RULES_MD}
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
description: Remember to-dos, reminders, and long-term goals on the user's personal KEYZOR list, and answer "what should I work on today?". Also proactively track feature flowcharts, stage handoffs (design.md, PRs, prototypes, staging deploys), and the 4 Core Status Questions in KEYZOR through the KEYZOR MCP server. Activate when the user asks to remember, add, or finish something, mentions a future obligation, or is brainstorming features, finishing design docs, handing work to developers, demoing prototypes, opening PRs, or deploying.
keyzor_skill_version: ${KEYZOR_SKILL_VERSION}
---

# KEYZOR — Agent Skill

KEYZOR (${baseUrl}) keeps the user's personal to-do list and tracks where each feature of their software projects stands. You update it through the **KEYZOR MCP server** at \`${getMcpUrl(baseUrl)}\`, acting as the signed-in user, limited to the projects and permissions they approved in their browser.

This skill contains no secrets. Never ask the user for an API key or token, and never store one.

## 1. Connection

If KEYZOR tools (\`whoami\`, \`list_projects\`, …) are available, you're connected. Skip to section 2.

If they aren't, ask the user to connect you (one time per machine):

${setup}

If your environment can't use MCP servers at all, use the KEYZOR CLI instead: replace this skill with \`curl -s "${baseUrl}/hello?format=skill&via=cli"\`.

The user approves the connection in KEYZOR and picks which projects you may update. They can change or revoke it any time under **Agents** in KEYZOR.

If a tool says a project or permission isn't allowed, tell the user and suggest they add it under the **Agents** button on that project. Don't look for workarounds.

${KEYZOR_PERSONAL_RULES_MD}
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
