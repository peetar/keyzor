import { NextResponse } from "next/server";
import { EnrichedFeature } from "@/lib/services/lifecycle-service";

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
  -H "Authorization: Bearer <KEYZOR_ACCESS_TOKEN>" \\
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

  const headers: Record<string, string> = {
    "X-Keyzor-Protocol": "KEYZOR-Instructional-API/1.0",
  };

  if (
    markdownAlternative &&
    (format === "markdown" || accept.includes("text/markdown"))
  ) {
    return new NextResponse(markdownAlternative, {
      status,
      headers: { ...headers, "Content-Type": "text/markdown; charset=utf-8" },
    });
  }

  return NextResponse.json(
    {
      ok: status >= 200 && status < 300,
      agent_guidance: guidance,
      data,
    },
    { status, headers }
  );
}

/** How agents work with personal lists. Shared by the skills and the MCP server instructions. */
export const KEYZOR_PERSONAL_RULES_MD = `## Personal lists

A project of type \`personal\` is the user's own list of to-dos, reminders, and long-term goals. It is not software work: it has no flowchart, stages, owners, or milestones, and the software rules don't apply to it.

- **Any folder**: use the list whenever the user asks, whatever repository you're in. There's nothing to match.
- **Adding**: when the user asks you to remember, track, or add something, add it with \`add_items\` and confirm in one line with any dates. Don't ask permission first.
- **Offering**: when the user mentions a future obligation in passing (a warranty, a renewal, "we should really…"), offer to add it.
- **Dates**: work out real dates yourself and say what they are. For anything that expires, set \`due_on\` to the deadline and \`surface_on\` early enough to act. For example, a free tune-up within a year of purchase surfaces at 11 months and is due at 12.
- **"What should I work on?"**: call \`what_now\`, then suggest one to three things and say why.
- **Finishing**: when the user says they did something, find it with \`list_items\` and call \`complete_item\`. If several items could match, ask which.
- **Privacy**: never put personal items in commits, pull requests, code, or shared documents, and don't bring them up unasked during unrelated work.
`;

/** The 4 Core Questions and the 5 proactive triggers for software projects. Shared by the legacy skill, the MCP skill, and the MCP server instructions. */
export const KEYZOR_BEHAVIOR_RULES_MD = `## Core Philosophy: The 4 Questions & Proactive Milestone Prompts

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

`;
