/**
 * Secret-free setup snippets for connecting an agent to the KEYZOR MCP server.
 * Pure functions with no server imports: used by the dashboard, /hello and the
 * skill-update notice alike.
 */
export type AgentClientId = "claude" | "claude_app" | "antigravity" | "gemini" | "cursor" | "other" | "cli";

export const DEFAULT_PUBLIC_BASE_URL = "https://keyzor.vercel.app";

/** `npx @keyzor/cli login`, plus --url when this deployment isn't the CLI's default server. */
export function buildCliLoginCommand(baseUrl: string): string {
  const base = baseUrl.replace(/\/$/, "");
  return base === DEFAULT_PUBLIC_BASE_URL ? "npx @keyzor/cli login" : `npx @keyzor/cli login --url ${base}`;
}

export interface AgentSetupSnippet {
  id: AgentClientId;
  label: string;
  /** What to run or paste. Contains no secrets. */
  snippet: string;
  /** What to do with it, in order. Shown as a list on /start. */
  steps: string[];
  /** Exceptions worth knowing, shown after the steps. */
  note?: string;
  /** The steps and note as one line, for the Agents pop-up and skill files. */
  hint: string;
}

export function getMcpUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/$/, "")}/mcp`;
}

export function buildAgentSetupSnippets(baseUrl: string): AgentSetupSnippet[] {
  const mcpUrl = getMcpUrl(baseUrl);
  const snippets: Array<Omit<AgentSetupSnippet, "hint">> = [
    {
      id: "claude",
      label: "Claude Code",
      snippet: `claude mcp add --transport http keyzor ${mcpUrl}`,
      steps: ["Run this in a terminal.", "Type /mcp in Claude Code and choose keyzor → Authenticate. Your browser opens."],
    },
    {
      id: "claude_app",
      label: "Claude app (web, desktop, phone)",
      snippet: mcpUrl,
      steps: [
        "On claude.ai or in the desktop app, open Customize → Connectors.",
        "Click Add → Custom → Web, name it Keyzor, and paste this address.",
        "Connect it. Your browser opens.",
      ],
      note: "The phone app can't add it, but once it's connected it works there too, on the same Claude account.",
    },
    {
      id: "antigravity",
      label: "Antigravity",
      snippet: mcpUrl,
      steps: [
        "Open Plugins → Installed → MCP Servers and click +, then + Custom.",
        "Paste this address, click Continue, then Add.",
        "Click Authenticate next to keyzor. Your browser opens.",
      ],
      note: `If you don't see MCP Servers, set Settings → General → Interface Layout to Software Engineering. In the Antigravity CLI, run agy mcp add keyzor ${mcpUrl}, then type /mcp and choose Authenticate.`,
    },
    {
      id: "gemini",
      label: "Gemini CLI",
      snippet: `gemini mcp add --transport http keyzor ${mcpUrl}`,
      steps: ["Run this in a terminal.", "Run /mcp auth keyzor inside Gemini CLI. Your browser opens."],
    },
    {
      id: "cursor",
      label: "Cursor",
      snippet: JSON.stringify({ mcpServers: { keyzor: { url: mcpUrl } } }, null, 2),
      steps: ["Add this to ~/.cursor/mcp.json (or .cursor/mcp.json in the repo).", "Cursor prompts you to sign in on first use."],
    },
    {
      id: "other",
      label: "Other MCP client",
      snippet: mcpUrl,
      steps: ["Add this as a remote (Streamable HTTP) MCP server.", "Sign in when your browser opens. There's no key to paste."],
    },
    {
      id: "cli",
      label: "No MCP / scripts",
      snippet: buildCliLoginCommand(baseUrl),
      steps: ["Run this in a terminal and confirm the code in your browser.", "Run npx @keyzor/cli --help to see the commands."],
      note: "For agents without MCP support, scripts, and remote machines. Needs Node.js 18+.",
    },
  ];
  return snippets.map((s) => ({ ...s, hint: [...s.steps, s.note].filter(Boolean).join(" ") }));
}
