/**
 * Secret-free setup snippets for connecting an agent to the KEYZOR MCP server.
 * Pure functions with no server imports: used by the dashboard, /hello and the
 * skill-update notice alike.
 */
export type AgentClientId = "claude" | "claude_app" | "gemini" | "cursor" | "other" | "cli";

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
  hint: string;
}

export function getMcpUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/$/, "")}/mcp`;
}

export function buildAgentSetupSnippets(baseUrl: string): AgentSetupSnippet[] {
  const mcpUrl = getMcpUrl(baseUrl);
  return [
    {
      id: "claude",
      label: "Claude Code",
      snippet: `claude mcp add --transport http keyzor ${mcpUrl}`,
      hint: "Run in a terminal, then type /mcp in Claude Code and choose keyzor → Authenticate. Your browser opens to approve it.",
    },
    {
      id: "claude_app",
      label: "Claude app (web, desktop, phone)",
      snippet: mcpUrl,
      hint: "On claude.ai or in the desktop app, open Settings → Connectors → Add custom connector and paste this address. After you approve it, it also works in the phone app on the same account.",
    },
    {
      id: "gemini",
      label: "Gemini CLI",
      snippet: `gemini mcp add --transport http keyzor ${mcpUrl}`,
      hint: "Run in a terminal, then run /mcp auth keyzor inside Gemini CLI. Your browser opens to approve it.",
    },
    {
      id: "cursor",
      label: "Cursor",
      snippet: JSON.stringify({ mcpServers: { keyzor: { url: mcpUrl } } }, null, 2),
      hint: "Add to ~/.cursor/mcp.json (or .cursor/mcp.json in the repo). Cursor prompts you to sign in on first use.",
    },
    {
      id: "other",
      label: "Other MCP client",
      snippet: mcpUrl,
      hint: "Add this as a remote (Streamable HTTP) MCP server. Sign-in uses OAuth in your browser; there's no key to paste.",
    },
    {
      id: "cli",
      label: "No MCP / scripts",
      snippet: buildCliLoginCommand(baseUrl),
      hint: "For agents without MCP support, scripts, and remote machines. Run in a terminal, confirm the code in your browser, then run npx @keyzor/cli --help to see the commands. Needs Node.js 18+.",
    },
  ];
}
