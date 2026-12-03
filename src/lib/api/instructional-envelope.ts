import { NextResponse } from "next/server";
import { EnrichedFeature, EnrichedProject } from "@/lib/services/lifecycle-service";
import {
  buildSkillUpdateNotice,
  getRequestBaseUrl,
  KEYZOR_SKILL_VERSION,
  SKILL_VERSION_HEADER,
  SkillUpdateNotice,
} from "@/lib/api/skill-version";

export interface AgentGuidanceBlock {
  protocol: "KEYZOR-Instructional-API/1.0";
  headline: string;
  four_questions_snapshot?: {
    "1_where_is_this_feature": string;
    "2_who_is_working_on_it": string;
    "3_when_do_we_want_it_done": string;
    "4_when_do_we_expect_it_done": string;
    schedule_status: string;
  };
  current_stage_instructions?: string;
  proactive_milestone_prompt_rule: string;
  next_recommended_api_calls: Array<{
    when_to_call: string;
    method: string;
    endpoint: string;
    example_body?: Record<string, unknown>;
  }>;
  /** Present only when the calling agent's skill is older than KEYZOR_SKILL_VERSION. */
  skill_update?: SkillUpdateNotice;
}

export function buildFeatureGuidance(
  feature: EnrichedFeature,
  baseUrl: string,
  actionHeadline: string
): AgentGuidanceBlock {
  const currentStage =
    feature.stages.find((s) => s.id === feature.currentStageId) ||
    feature.stages.find((s) => s.status === "in_progress") ||
    feature.stages[0];

  const currentIdx = feature.stages.findIndex((s) => s.id === currentStage?.id);
  const nextStage =
    currentIdx >= 0 && currentIdx + 1 < feature.stages.length
      ? feature.stages[currentIdx + 1]
      : null;

  const q = feature.fourQuestions;
  const varianceText =
    q.scheduleVarianceDays === null
      ? "Dates not fully set"
      : q.scheduleVarianceDays === 0
      ? "On Track (0d variance)"
      : q.scheduleVarianceDays > 0
      ? `Slipping by +${q.scheduleVarianceDays} days`
      : `${Math.abs(q.scheduleVarianceDays)} days ahead of target`;

  return {
    protocol: "KEYZOR-Instructional-API/1.0",
    headline: actionHeadline,
    four_questions_snapshot: {
      "1_where_is_this_feature": `${q.where.stageName} (Stage ${q.where.stageIndex + 1} of ${q.where.totalStages} — ${q.where.percentComplete}% complete)`,
      "2_who_is_working_on_it": q.who,
      "3_when_do_we_want_it_done": q.whenWantDone || "Not set",
      "4_when_do_we_expect_it_done": q.whenExpectDone || "Not set",
      schedule_status: varianceText,
    },
    current_stage_instructions:
      currentStage?.agentInstructions ||
      "Complete the work for this stage, attach any relevant links (design.md, GitHub PR, staging URL), and advance when ready.",
    proactive_milestone_prompt_rule:
      currentStage?.proactiveTrigger ||
      "Whenever a milestone is reached in the workspace (e.g., finishing design.md, opening a PR, deploying to staging), proactively ask the developer: 'Would you like to update the KEYZOR flowchart?'",
    next_recommended_api_calls: [
      ...(nextStage
        ? [
            {
              when_to_call: `When moving from '${currentStage?.name}' to '${nextStage.name}'`,
              method: "PATCH",
              endpoint: `${baseUrl}/api/v1/features/${feature.id}/status`,
              example_body: {
                action: "advance",
                currentOwner: nextStage.owner || feature.currentOwner,
                expectedDate: feature.expectedDate,
                notes: `Completed ${currentStage?.name}; entering ${nextStage.name}.`,
                links: [
                  {
                    label: "Deliverable / PR / Spec Link",
                    url: "https://github.com/org/repo/pull/123",
                  },
                ],
              },
            },
          ]
        : []),
      {
        when_to_call:
          "When attaching a design.md link, GitHub PR, Trello card, or updating Who/When without changing stage (or pass 'content' + 'filename' instead of 'url' to host Markdown directly on KEYZOR)",
        method: "PATCH",
        endpoint: `${baseUrl}/api/v1/features/${feature.id}/status`,
        example_body: {
          currentOwner: feature.currentOwner,
          targetDate: feature.targetDate,
          expectedDate: feature.expectedDate,
          notes: "Updated status & attached hosted design.md",
          links: [
            {
              label: "Architecture design.md",
              filename: "design.md",
              content: "# Architecture\n\n...",
              linkType: "design_doc",
            },
          ],
        },
      },
      ...(feature.status !== "completed"
        ? [
            {
              when_to_call:
                "When completing this feature (100% shipped to production)",
              method: "PATCH",
              endpoint: `${baseUrl}/api/v1/features/${feature.slug}/status`,
              example_body: {
                stageName:
                  feature.stages[feature.stages.length - 1]?.name ||
                  "Live in Production",
                status: "completed",
                currentOwner: "Released",
                notes: "Feature verified, merged, and live in production.",
                links: [
                  {
                    label: "Release / PR Link",
                    url: "https://github.com/org/repo/pull/123",
                    linkType: "pr",
                  },
                ],
              },
            },
          ]
        : []),
    ],
  };
}

export function formatFeatureMarkdownForAgent(
  feature: EnrichedFeature,
  guidance: AgentGuidanceBlock
): string {
  const stageFlow = feature.stages
    .map((s, idx) => {
      const icon =
        s.status === "completed"
          ? "[x]"
          : s.id === feature.currentStageId || s.status === "in_progress"
          ? "[● ACTIVE]"
          : "[ ]";
      return `${idx + 1}. ${icon} **${s.name}** (Owner: ${s.owner || "—"}) ${
        s.actualStartDate ? `[Started: ${s.actualStartDate}]` : ""
      } ${s.actualEndDate ? `[Done: ${s.actualEndDate}]` : ""}`;
    })
    .join("\n");

  const linksMd =
    feature.links.length > 0
      ? feature.links
          .map((l) =>
            l.isHosted && l.rawUrl
              ? `- [${l.label}](${l.url}) (${l.linkType}, Hosted Markdown — raw: \`${l.rawUrl}\`)`
              : `- [${l.label}](${l.url}) (${l.linkType})`
          )
          .join("\n")
      : "- None attached yet";

  return `# KEYZOR Instructional Response: ${feature.title}
> **Status**: ${guidance.headline}

## The 4 Core Status Questions
- **Where is this feature?**: ${guidance.four_questions_snapshot?.["1_where_is_this_feature"]}
- **Who is working on it?**: ${guidance.four_questions_snapshot?.["2_who_is_working_on_it"]}
- **When do we want it done?**: ${guidance.four_questions_snapshot?.["3_when_do_we_want_it_done"]}
- **When do we expect it done?**: ${guidance.four_questions_snapshot?.["4_when_do_we_expect_it_done"]} (${guidance.four_questions_snapshot?.schedule_status})

## Flowchart Stages
${stageFlow}

## Attached Links
${linksMd}

## Instructions for Coding Agent
- **Current Stage Expectation**: ${guidance.current_stage_instructions}
- **Proactive Milestone Trigger**: ${guidance.proactive_milestone_prompt_rule}

### Next Recommended API Call
\`\`\`bash
curl -X PATCH "${guidance.next_recommended_api_calls[0]?.endpoint}" \\
  -H "Authorization: Bearer <YOUR_KEYZOR_API_KEY>" \\
  -H "${SKILL_VERSION_HEADER}: ${KEYZOR_SKILL_VERSION}" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(guidance.next_recommended_api_calls[0]?.example_body, null, 2)}'
\`\`\`
`;
}

export function respondInstructional(
  req: Request,
  data: Record<string, unknown>,
  guidance: AgentGuidanceBlock,
  markdownAlternative?: string,
  status = 200
) {
  const url = new URL(req.url);
  const accept = req.headers.get("accept") || "";
  const format = url.searchParams.get("format");

  // Old skills (no or outdated X-Keyzor-Skill-Version) are told to update themselves.
  const skillUpdate = buildSkillUpdateNotice(req, getRequestBaseUrl(req));
  const finalGuidance: AgentGuidanceBlock = skillUpdate
    ? { ...guidance, skill_update: skillUpdate }
    : guidance;
  const headers: Record<string, string> = {
    "X-Keyzor-Protocol": "KEYZOR-Instructional-API/1.0",
  };
  if (skillUpdate) {
    headers["X-Keyzor-Skill-Update"] = "required";
  }

  if (
    markdownAlternative &&
    (format === "markdown" || accept.includes("text/markdown"))
  ) {
    const markdown = skillUpdate
      ? [
          `> **KEYZOR skill update required:** ${skillUpdate.instructions}`,
          ">",
          "> " + "`" + skillUpdate.fetch_command + "`",
          "",
          markdownAlternative,
        ].join("\n")
      : markdownAlternative;
    return new NextResponse(markdown, {
      status,
      headers: { ...headers, "Content-Type": "text/markdown; charset=utf-8" },
    });
  }

  return NextResponse.json(
    {
      ok: status >= 200 && status < 300,
      agent_guidance: finalGuidance,
      data,
    },
    { status, headers }
  );
}

export function generateKeyzorSkillMarkdown(
  baseUrl: string,
  projects: EnrichedProject[],
  _unusedApiKeyHint?: string
): string {
  const projectListMd =
    projects.length > 0
      ? projects
          .map(
            (p) =>
              `- **${p.name}** (slug: \`${p.slug}\`, id: \`${p.id}\`) — ${p.features.length} features tracked`
          )
          .join("\n")
      : "- No projects created yet. Create one via `POST /api/v1/projects`.";

  return `---
name: keyzor-project-tracker
description: Proactively track feature flowcharts, Gantt timelines, stage handoffs (design.md, PRs, prototypes, staging deploys), and the 4 Core Status Questions in KEYZOR. Activate whenever brainstorming new features, finishing architecture docs (design.md), handing work to dev teams, demoing prototypes, opening PRs, or deploying to test/prod.
keyzor_skill_version: ${KEYZOR_SKILL_VERSION}
---

# KEYZOR — AI Agent Skill & Instructional API Guide

Welcome, Coding Agent! You have connected to **KEYZOR** (\`${baseUrl}\`), an AI-native project & feature flowchart tracker built for software architects and agentic developers.

## 1. How to Install This Skill Locally (GitGuardian / Secret-Safe)
1. **Store Your API Key in \`.env.local\` (NEVER inside \`SKILL.md\` or tracked files)**:
   - Add \`KEYZOR_API_KEY=<YOUR_KEYZOR_API_KEY>\` to your local \`.env.local\` file and ensure \`.env.local\` is listed in \`.gitignore\`.
   - **Never** hardcode a live \`kz_live_...\` bearer token inside \`SKILL.md\` or commit it to git.
2. **Save This Skill File**:
   - **Antigravity / Gemini**: \`.agent/skills/keyzor/SKILL.md\`
   - **Claude Code**: \`.claude/skills/keyzor/SKILL.md\`
   - **Cursor**: \`.cursor/rules/keyzor.mdc\`

---

## 2. Core Philosophy: The 4 Questions & Proactive Milestone Prompts

KEYZOR is intentionally **not** a bloated ticket tracker. It exists to answer **4 Core Questions** for every feature at a glance:
1. **Where is this feature?** (Current stage in the Flowchart / Gantt timeline)
2. **Who is working on it?** (\`currentOwner\` — e.g. \`"CPO"\`, \`"Lead Architect"\`, \`"India Dev Team"\`, \`"Antigravity Agent"\`)
3. **When do we want it done?** (\`targetDate\` — e.g. \`YYYY-MM-DD\`, or flexible/fuzzy e.g. \`"Q1 2027"\`, \`"TBD"\`, or optional/omitted if timeline is fluid)
4. **When do we expect it to be done?** (\`expectedDate\` — e.g. \`YYYY-MM-DD\`, or flexible/fuzzy e.g. \`"Mid Dec"\`, \`"TBD"\`, or optional/omitted)

### YOUR PROACTIVE BEHAVIOR RULES (MANDATORY OPERATIONAL PROTOCOL)

Whenever a milestone, design handoff, deploy, or scope shift occurs, **proactively ask**:
> **"Would you like me to update the KEYZOR flowchart?"**

Follow these 5 specific operational triggers:

1. **Design / Plan / Spec Handoff Trigger (CRITICAL)**:
   - **When**: Whenever you or the user create, edit, or finalize any design doc, architecture specification, RFC, or implementation plan (e.g., \`design.md\`, \`architecture.md\`, \`plan.md\`, \`implementation_plan.md\`, \`spec.md\`, OpenAPI contract).
   - **Action**: Proactively ask:
     > *"I see we just created/updated \`[filename]\`. Would you like me to attach this design doc link to KEYZOR and advance the flowchart to 'Architecture & design.md' (or 'Handed Over to Dev')?"*

2. **Git Push & Deployment Completion Hook (CRITICAL)**:
   - **When**: Before or immediately after executing \`git push\`, opening a PR (\`gh pr create\`), or running a deployment command (\`vercel --prod\`, \`npm run deploy\`, Docker release).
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

---

## 3. Authentication & Multi-Project Workspace Resolution

Your KEYZOR API Key is **user-scoped**: it authenticates your user account and grants access to all projects where you are an Owner or Collaborator.

Read \`KEYZOR_API_KEY\` from your gitignored \`.env.local\` file and pass it in the \`Authorization\` header on all requests. Never put the key in a URL. Also send the skill version header on every request:
\`\`\`http
Authorization: Bearer $KEYZOR_API_KEY
${SKILL_VERSION_HEADER}: ${KEYZOR_SKILL_VERSION}
Content-Type: application/json
\`\`\`

### Keeping This Skill Up to Date
This is KEYZOR skill version ${KEYZOR_SKILL_VERSION}. If any response contains \`agent_guidance.skill_update\`, your skill is out of date: run its \`fetch_command\`, overwrite this SKILL.md with the response, and tell the user you updated their KEYZOR skill. The request that returned the notice was still processed normally.

### Multi-Project Workspace Resolution (CRITICAL)
Because a single user API key can access multiple projects across different codebases, you **MUST** ensure you are reading and updating the project that matches the user's current workspace:
1. Inspect the current workspace directory name, \`package.json\` name, or \`git remote -v\` repository name.
2. Query \`GET ${baseUrl}/api/v1/projects\` (or check Section 4 below) and match the current workspace/repository to the corresponding \`projectSlug\`.
3. **Never blindly default to the first project in the list** if it does not match the current repository. If no existing project matches the current repository, or if there is any ambiguity, ask the user which KEYZOR project to target (or offer to create a new project via \`POST /api/v1/projects\`).

---

## 4. Accessible Projects for This Account (Snapshot)
${projectListMd}

---

## 5. Instructional API Endpoints Reference

Every endpoint returns an \`agent_guidance\` envelope telling you the current state of the 4 Core Questions, expectations for the active stage, and the exact payload for your next transition.

> **Tip for AI Agents:** You can use either the full ID (\`feat_e70bc59839\`) or the URL slug (\`decouple-screening-from-registration-triage\`) interchangeably in all \`/api/v1/features/:idOrSlug\` routes. Both \`PATCH /api/v1/features/:idOrSlug\` and \`PATCH /api/v1/features/:idOrSlug/status\` are supported.

### A. List All Accessible Projects & Feature Summaries
\`\`\`bash
curl -s "${baseUrl}/api/v1/projects" \\
  -H "Authorization: Bearer $KEYZOR_API_KEY" \\
  -H "${SKILL_VERSION_HEADER}: ${KEYZOR_SKILL_VERSION}"
\`\`\`

### B. Inspect a Specific Project's Features & Stages
\`\`\`bash
curl -s "${baseUrl}/api/v1/projects/<projectSlug>" \\
  -H "Authorization: Bearer $KEYZOR_API_KEY" \\
  -H "${SKILL_VERSION_HEADER}: ${KEYZOR_SKILL_VERSION}"
\`\`\`

### C. Create a New Feature Flowchart (or Batch-Create Multiple Features)
You can omit \`customStages\` to use the project's default 7-stage Architect Lifecycle (\`Brainstorming & Scope\` → \`Architecture & design.md\` → \`Handed Over to Dev\` → \`Prototype Demo\` → \`Deployed on Dev/Test\` → \`Bugfixes & Feedback\` → \`Live in Production\`), OR pass \`customStages\` tailored to the feature!
You can also pass optional \`stageName\`, \`status\` (e.g. \`"completed"\`), \`notes\`, and \`links\` at creation time to initialize a feature directly into an advanced or completed stage without a second request:

\`\`\`bash
curl -X POST "${baseUrl}/api/v1/projects/<projectSlug>/features" \\
  -H "Authorization: Bearer $KEYZOR_API_KEY" \\
  -H "${SKILL_VERSION_HEADER}: ${KEYZOR_SKILL_VERSION}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "Customer Usage Export API",
    "summary": "Brainstormed with CEO: CSV/Parquet export endpoint for enterprise billing.",
    "currentOwner": "Lead Architect + Coding Agent",
    "targetDate": "2026-11-15",
    "expectedDate": "2026-11-14",
    "priority": "high",
    "stageName": "Architecture & design.md",
    "notes": "Initial scope and architecture spec drafted.",
    "links": [
      {
        "label": "Implementation Spec",
        "url": "https://github.com/org/repo/blob/main/spec.md",
        "linkType": "design_doc"
      }
    ]
  }'
\`\`\`

#### Batch Feature Ingestion (\`POST /api/v1/projects/<projectSlug>/features/batch\`)
To seed a roadmap or create multiple features in a single HTTP request:
\`\`\`bash
curl -X POST "${baseUrl}/api/v1/projects/<projectSlug>/features/batch" \\
  -H "Authorization: Bearer $KEYZOR_API_KEY" \\
  -H "${SKILL_VERSION_HEADER}: ${KEYZOR_SKILL_VERSION}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "features": [
      {
        "title": "Inpatient Module",
        "summary": "Ward bed management and clinical rounding.",
        "stageName": "Bugfixes & Feedback",
        "currentOwner": "QA Team",
        "targetDate": "2026-11-15"
      },
      {
        "title": "Cashier Partial Payments",
        "summary": "Accept fractional payments with dynamic ledger balance tracking.",
        "stageName": "Live in Production",
        "status": "completed",
        "currentOwner": "Released",
        "targetDate": "2026-10-27"
      }
    ]
  }'
\`\`\`

### D. Advance Stage, Update the 4 Questions, or Attach Links (design.md, GitHub PR, Trello, Preview URL)
Use \`PATCH /api/v1/features/<featureIdOrSlug>/status\` (or alias \`PATCH /api/v1/features/<featureIdOrSlug>\`) for all updates:
- Set \`"action": "advance"\` to move to the next stage in the flowchart.
- Set \`"action": "return"\` (or \`"previous"\`) to step back to the previous stage if a task was accidentally advanced or needs rework.
- Or set \`"stageName": "Handed Over to Dev"\` to jump to a specific stage by name.
- Or omit \`"action"\`/\`"stageName"\` to simply update \`currentOwner\`, \`targetDate\`, \`expectedDate\`, \`notes\`, or attach \`links\`.

\`\`\`bash
curl -X PATCH "${baseUrl}/api/v1/features/<featureSlug>/status" \\
  -H "Authorization: Bearer $KEYZOR_API_KEY" \\
  -H "${SKILL_VERSION_HEADER}: ${KEYZOR_SKILL_VERSION}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "action": "advance",
    "currentOwner": "India Dev Team",
    "expectedDate": "2026-11-08",
    "notes": "Architecture design.md finalized and delivered to dev team.",
    "links": [
      {
        "label": "Architecture design.md",
        "url": "https://github.com/org/repo/blob/main/design.md",
        "linkType": "design_doc"
      }
    ]
  }'
\`\`\`

#### Hosting Text-Only Markdown Files Directly on KEYZOR (Agent-to-Agent Sharing)
When a \`design.md\`, \`plan.md\`, or \`spec.md\` lives only in your local workspace or a private repo, **do not pass a \`file://\` path**. Instead, pass \`content\` and \`filename\` inside \`links[]\` (max 512 KB per doc, no multipart upload needed):
- KEYZOR stores the Markdown, generates a hosted viewer URL (\`/docs/doc_...\`), and returns \`rawUrl\` (\`/api/v1/docs/doc_...\`).
- Re-submitting with the same \`filename\` (or \`label\`) updates the hosted document in place.
- Other agents can fetch the raw Markdown via \`GET ${baseUrl}/api/v1/docs/<docId>\` using their \`KEYZOR_API_KEY\`.

\`\`\`javascript
// Example: attach local design.md inline using the Node.js helper below
await keyzorRequest('PATCH', '/api/v1/features/<featureSlug>/status', {
  notes: 'Attached hosted design.md for cross-agent review.',
  links: [{
    label: 'Architecture design.md',
    filename: 'design.md',
    linkType: 'design_doc',
    content: fs.readFileSync('design.md', 'utf8')
  }]
});
\`\`\`

### Completing a Feature (100% Shipped)
To advance a feature to the final stage and mark it 100% complete:

\`\`\`bash
curl -X PATCH "${baseUrl}/api/v1/features/<featureSlug>/status" \\
  -H "Authorization: Bearer $KEYZOR_API_KEY" \\
  -H "${SKILL_VERSION_HEADER}: ${KEYZOR_SKILL_VERSION}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "stageName": "Live in Production",
    "status": "completed",
    "currentOwner": "Released",
    "notes": "Feature verified, merged, and live in production.",
    "links": [
      {
        "label": "Release / PR Link",
        "url": "https://github.com/org/repo/pull/123",
        "linkType": "pr"
      }
    ]
  }'
\`\`\`

### E. Zero-Dependency Node.js Helper (PowerShell & Windows Safe, Reads \`.env.local\`)
Inline \`curl\` with complex JSON payloads can encounter quoting issues in PowerShell and Windows shells. Use this cross-platform Node.js snippet, which automatically loads \`KEYZOR_API_KEY\` from \`.env.local\`:

\`\`\`javascript
// Quick Keyzor API Helper (zero dependencies, reads KEYZOR_API_KEY from .env.local)
const https = require('https');
const fs = require('fs');

function getKeyzorApiKey() {
  if (process.env.KEYZOR_API_KEY) return process.env.KEYZOR_API_KEY.trim();
  for (const file of ['.env.local', '.env']) {
    if (fs.existsSync(file)) {
      const match = fs.readFileSync(file, 'utf8').match(/^KEYZOR_API_KEY=(.+)$/m);
      if (match) return match[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  throw new Error('KEYZOR_API_KEY not found in environment or .env.local');
}

function keyzorRequest(method, path, body, apiKey = getKeyzorApiKey()) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : '';
    const req = https.request({
      hostname: 'keyzor.vercel.app',
      path,
      method,
      headers: {
        'Authorization': \`Bearer \${apiKey}\`,
        '${SKILL_VERSION_HEADER}': '${KEYZOR_SKILL_VERSION}',
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve(JSON.parse(data)));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}
\`\`\`
`;
}

export function generateSetupInstructionsMarkdown(baseUrl: string): string {
  return `---
name: keyzor-setup
description: Instructions to connect an AI coding agent to KEYZOR when no API key is provided.
---

# KEYZOR — Agent Setup Instructions

> **Notice**: No API key was provided with this request.

To connect your AI coding agent (Antigravity, Cursor, Claude Code) to KEYZOR and start tracking feature flowcharts:

1. **Log in**:
   Open [${baseUrl}](${baseUrl}) in your browser and sign in.

2. **Create a project**:
   If you don't have a project yet, create your first project on the dashboard.

3. **Generate an Agent API Key**:
   Click the **"Agent Skill (/hello)"** button in the top navigation bar and click **"Generate New Key"**. Your secret key will be generated securely (e.g. \`kz_live_...\`).

4. **Query with your valid key**:
   Instruct your agent:
   \`\`\`bash
   Save KEYZOR_API_KEY=<YOUR_AGENT_KEY> in your gitignored .env.local, then fetch ${baseUrl}/hello?format=skill with the header "Authorization: Bearer $KEYZOR_API_KEY" and save the returned instructions as your KEYZOR skill (SKILL.md).
   \`\`\`

Once installed with your unique key, your agent will proactively track your feature flowcharts, design.md handoffs, prototype demos, and PRs!
`;
}
