import { NextResponse } from "next/server";
import {
  listProjects,
  authenticateAgentRequest,
} from "@/lib/services/lifecycle-service";
import { generateKeyzorSkillMarkdown } from "@/lib/api/instructional-envelope";
import {
  buildSkillFetchCommand,
  KEYZOR_SKILL_VERSION,
  LEGACY_KEY_SKILL_VERSION,
} from "@/lib/api/skill-version";
import { generateCliSkillMarkdown, generateMcpSkillMarkdown } from "@/lib/mcp/skill";
import { buildAgentSetupSnippets, getMcpUrl } from "@/lib/mcp/setup";

function getBaseUrl(req: Request): string {
  const url = new URL(req.url);
  const proto =
    req.headers.get("x-forwarded-proto") || url.protocol.replace(":", "");
  const host =
    req.headers.get("x-forwarded-host") ||
    req.headers.get("host") ||
    url.host;
  return `${proto}://${host}`;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const format = url.searchParams.get("format");
  const accept = req.headers.get("accept") || "";
  const userAgent = (req.headers.get("user-agent") || "").toLowerCase();

  const baseUrl = getBaseUrl(req);

  // API keys must never travel in URLs (they end up in access logs, proxies and
  // shell history). Reject ?key= outright and never echo the value back.
  if (url.searchParams.has("key")) {
    const fetchCommand = buildSkillFetchCommand(baseUrl);
    const message =
      "API keys in the URL (?key=) are no longer accepted because URLs are logged. " +
      "Send the key in the Authorization header instead.";
    const steps = [
      "If KEYZOR_API_KEY is not already in your gitignored .env.local, save it there (use the key from the ?key= value you just tried; never write it into tracked files).",
      `Re-run the request with the key in a header: ${fetchCommand}`,
      "Save the response as your KEYZOR skill (SKILL.md), replacing any older version.",
      "Optional: because this key was sent in a URL, suggest the user generate a fresh key in the KEYZOR dashboard.",
    ];
    if (format === "json" || accept.includes("application/json")) {
      return NextResponse.json(
        { ok: false, error: message, fix: { fetch_command: fetchCommand, steps } },
        { status: 400 }
      );
    }
    const body =
      `Error 400: ${message}\n\nHow to fix (for AI agents):\n` +
      steps.map((s, i) => `${i + 1}. ${s}`).join("\n") +
      "\n";
    return new NextResponse(body, {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const authHeader = req.headers.get("authorization") || "";
  const bearer = authHeader.replace(/^Bearer\s+/i, "").trim();
  // OAuth agent tokens get the public skill; only legacy kz_live_ keys get the key-based one.
  const apiKey = bearer.startsWith("kzat_") ? "" : bearer;

  const isBrowserHtmlRequest =
    format === "html" ||
    (!format &&
      accept.includes("text/html") &&
      !userAgent.includes("curl") &&
      !userAgent.includes("wget") &&
      !userAgent.includes("python") &&
      !userAgent.includes("node") &&
      !userAgent.includes("claude") &&
      !userAgent.includes("antigravity"));

  // No legacy key: serve the public, secret-free MCP skill (v3).
  if (!apiKey) {
    // ?via=cli serves the variant for agents without MCP support (uses the keyzor CLI).
    const setupMarkdown =
      url.searchParams.get("via") === "cli" ? generateCliSkillMarkdown(baseUrl) : generateMcpSkillMarkdown(baseUrl);

    if (format === "json" || accept === "application/json") {
      return NextResponse.json(
        {
          protocol: "KEYZOR-Instructional-API/1.0",
          status: "connect_via_mcp",
          skill_version: KEYZOR_SKILL_VERSION,
          message:
            "Connect your AI coding agent to the KEYZOR MCP server. The user approves it in their browser; there is no API key to copy.",
          mcp_url: getMcpUrl(baseUrl),
          setup: buildAgentSetupSnippets(baseUrl),
          dashboard_url: baseUrl,
          login_url: `${baseUrl}/login`,
          skill_markdown: setupMarkdown,
          setup_markdown: setupMarkdown,
        },
        {
          status: 200,
          headers: {
            "X-Keyzor-Protocol": "KEYZOR-Instructional-API/1.0",
          },
        }
      );
    }

    if (!isBrowserHtmlRequest || format === "skill" || format === "markdown") {
      return new NextResponse(setupMarkdown, {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "X-Keyzor-Protocol": "KEYZOR-Instructional-API/1.0",
        },
      });
    }

    // Light-mode HTML instructions for browser visitors without a key
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>KEYZOR /hello — Agent Skill Setup</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-slate-50 text-slate-900 min-h-screen font-sans antialiased p-6">
  <div class="max-w-2xl mx-auto my-12 bg-white border border-slate-200 rounded-2xl shadow-sm p-8 space-y-6">
    <div class="flex items-center gap-3">
      <div class="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600 font-bold text-lg">
        K
      </div>
      <div>
        <h1 class="text-xl font-bold text-slate-900">KEYZOR Agent Protocol</h1>
        <p class="text-xs text-slate-500 font-mono">GET /hello • Connect an agent</p>
      </div>
    </div>

    <div class="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs leading-relaxed space-y-1">
      <div class="font-bold">No API keys needed</div>
      <p>Agents connect through the KEYZOR MCP server and you approve them in your browser. Pick the projects they may update, and revoke them any time.</p>
    </div>

    <ol class="space-y-4 text-xs text-slate-700">
      <li class="flex items-start gap-3">
        <span class="w-6 h-6 rounded-full bg-indigo-100 text-indigo-700 font-bold flex items-center justify-center shrink-0">1</span>
        <div>
          <strong class="text-slate-900">Log In:</strong> Sign in with your GitHub account to access your workspace.
        </div>
      </li>
      <li class="flex items-start gap-3">
        <span class="w-6 h-6 rounded-full bg-indigo-100 text-indigo-700 font-bold flex items-center justify-center shrink-0">2</span>
        <div>
          <strong class="text-slate-900">Create a Project:</strong> If you don't have one yet, click &ldquo;Create Project&rdquo; on the homepage.
        </div>
      </li>
      <li class="flex items-start gap-3">
        <span class="w-6 h-6 rounded-full bg-indigo-100 text-indigo-700 font-bold flex items-center justify-center shrink-0">3</span>
        <div>
          <strong class="text-slate-900">Connect your agent:</strong> Click the <em>Agents</em> button on a project and copy the setup command for Claude Code, Gemini CLI, or Cursor. For Claude Code: <code class="font-mono bg-slate-100 px-1 rounded">claude mcp add --transport http keyzor ${getMcpUrl(baseUrl)}</code>
        </div>
      </li>
    </ol>

    <div class="pt-4 border-t border-slate-200 flex items-center justify-between">
      <a href="/" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition">
        Go to Dashboard
      </a>
      <a href="/login" class="text-xs text-slate-500 hover:text-slate-800 font-medium">
        Sign In →
      </a>
    </div>
  </div>
</body>
</html>`;

    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Keyzor-Protocol": "KEYZOR-Instructional-API/1.0",
      },
    });
  }

  // Key was provided: validate key and fetch only the authenticated user's projects
  // Fetching the skill here means the agent is about to install the current version.
  const agentAuth = await authenticateAgentRequest("Bearer " + apiKey, {
    skillVersion: LEGACY_KEY_SKILL_VERSION,
  });
  if (!agentAuth.valid || !agentAuth.userId) {
    if (format === "json" || accept === "application/json") {
      return NextResponse.json(
        { ok: false, error: "Invalid or expired API key. Please generate a valid key from your KEYZOR dashboard." },
        { status: 401 }
      );
    }
    return new NextResponse(
      "Error 401: Invalid or expired API key. Please generate a valid key from your KEYZOR dashboard.",
      {
        status: 401,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      }
    );
  }

  const projects = await listProjects(agentAuth.userId);
  const skillMarkdown = generateKeyzorSkillMarkdown(baseUrl, projects);

  if (format === "json" || accept === "application/json") {
    return NextResponse.json(
      {
        protocol: "KEYZOR-Instructional-API/1.0",
        welcome:
          "Welcome to KEYZOR! This endpoint provides everything an AI coding agent needs to build a local KEYZOR skill and track feature flowcharts.",
        recommended_action_for_agent:
          "Store `KEYZOR_API_KEY` in `.env.local` (never inside tracked files), save the `skill_markdown` field below to `.agent/skills/keyzor/SKILL.md` (or `.claude/skills/keyzor/SKILL.md`), then query `GET /api/v1/projects`.",
        four_core_questions: [
          "1. Where is this feature? (currentStageId / stageName)",
          "2. Who is working on it? (currentOwner)",
          "3. When do we want it done? (targetDate YYYY-MM-DD)",
          "4. When do we expect it to be done? (expectedDate YYYY-MM-DD)",
        ],
        active_projects: projects.map((p) => ({
          id: p.id,
          slug: p.slug,
          name: p.name,
          feature_count: p.features.length,
        })),
        skill_markdown: skillMarkdown,
      },
      {
        headers: {
          "X-Keyzor-Protocol": "KEYZOR-Instructional-API/1.0",
        },
      }
    );
  }

  // Authenticated requests always receive raw Markdown. Browsers cannot send the
  // Authorization header, so there is no longer an HTML view that embeds the key.
  return new NextResponse(skillMarkdown, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "X-Keyzor-Protocol": "KEYZOR-Instructional-API/1.0",
      "Cache-Control": "no-store",
    },
  });
}
