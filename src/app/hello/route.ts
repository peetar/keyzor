import { NextResponse } from "next/server";
import {
  buildLegacyKeyRetiredBody,
  formatLegacyKeyRetiredText,
  hasLegacyKeyBearer,
  KEYZOR_SKILL_VERSION,
} from "@/lib/api/skill-version";
import { generateCliSkillMarkdown, generateKppSkillMarkdown, generateMcpSkillMarkdown } from "@/lib/mcp/skill";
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

  // Retired kz_live_ keys (Phase 4), whether in the header or the old ?key= URL
  // form: explain how to reconnect. Never echo the key back.
  if (url.searchParams.has("key") || hasLegacyKeyBearer(req.headers)) {
    const body = buildLegacyKeyRetiredBody(baseUrl);
    if (format === "json" || accept.includes("application/json")) {
      return NextResponse.json(body, { status: 401, headers: { "Cache-Control": "no-store" } });
    }
    return new NextResponse(formatLegacyKeyRetiredText(body), {
      status: 401,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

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

  // The public, secret-free MCP skill (v3). Any Authorization header is ignored.
  // ?via=cli serves the variant for agents without MCP support (uses the keyzor CLI).
  // ?for=kpp serves the small personal-project skill.
  const setupMarkdown =
    url.searchParams.get("for") === "kpp"
      ? generateKppSkillMarkdown(baseUrl)
      : url.searchParams.get("via") === "cli" ? generateCliSkillMarkdown(baseUrl) : generateMcpSkillMarkdown(baseUrl);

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
