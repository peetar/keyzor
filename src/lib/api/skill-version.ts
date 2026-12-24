/**
 * Skill versioning and the retired legacy API keys.
 *
 * v3 (agent auth v2, Phase 2): agents connect through the MCP server (or the
 * keyzor CLI) with a browser sign-in. The public skill is served by
 * GET /hello?format=skill.
 *
 * v4 (2026-12-23): KPPs (Keyzor personal projects).
 *
 * Phase 4 (2026-12-03): `kz_live_` API keys and the key-based v2 skill are
 * retired. Requests that still send one get a fixed, secret-free message telling
 * the agent how the user can reconnect. Pure module: no server imports, so the
 * middleware can use it.
 */
import { buildCliLoginCommand } from "@/lib/mcp/setup";

export const KEYZOR_SKILL_VERSION = 4;

/** Prefix of the retired legacy API keys. */
export const LEGACY_KEY_PREFIX = "kz_live_";
export const LEGACY_KEYS_RETIRED_ON = "2026-12-03";

/** Fetches the current MCP-based skill. Public: no key involved. */
export function buildPublicSkillFetchCommand(baseUrl: string): string {
  return `curl -s "${baseUrl}/hello?format=skill"`;
}

export function buildMcpConnectCommand(baseUrl: string): string {
  return `claude mcp add --transport http keyzor ${baseUrl}/mcp`;
}

/** True when the Authorization header carries a retired kz_live_ key. */
export function hasLegacyKeyBearer(headers: Headers): boolean {
  const raw = (headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  return raw.startsWith(LEGACY_KEY_PREFIX);
}

export interface LegacyKeyRetiredBody {
  ok: false;
  error: "legacy_api_key_retired";
  message: string;
  instructions: string;
  connect_command: string;
  cli_login_command: string;
  fetch_command: string;
}

/**
 * The response body for a request that used a retired kz_live_ key. Built only
 * from constants and the server's own base URL, never from the request.
 */
export function buildLegacyKeyRetiredBody(baseUrl: string): LegacyKeyRetiredBody {
  return {
    ok: false,
    error: "legacy_api_key_retired",
    message: `KEYZOR API keys (kz_live_…) were retired on ${LEGACY_KEYS_RETIRED_ON}. Agents now connect with a browser sign-in instead.`,
    instructions:
      "Tell the user: \"KEYZOR no longer accepts API keys. To reconnect me, run the command below and approve it in your browser; " +
      "you pick which projects I may update and can revoke it any time under Agents in KEYZOR.\" " +
      "Show them `connect_command` if you support MCP servers, otherwise `cli_login_command`. " +
      "Once connected, replace your KEYZOR SKILL.md with the output of `fetch_command` (no key needed; add `&via=cli` to the URL if you use the CLI), " +
      "stop using KEYZOR_API_KEY, and suggest the user delete it from .env.local.",
    connect_command: buildMcpConnectCommand(baseUrl),
    cli_login_command: buildCliLoginCommand(baseUrl),
    fetch_command: buildPublicSkillFetchCommand(baseUrl),
  };
}

export function formatLegacyKeyRetiredText(body: LegacyKeyRetiredBody): string {
  return (
    `Error 401: ${body.message}\n\n` +
    `How to fix (for AI agents): ${body.instructions}\n\n` +
    `connect_command: ${body.connect_command}\n` +
    `cli_login_command: ${body.cli_login_command}\n` +
    `fetch_command: ${body.fetch_command}\n`
  );
}

/** Same base-URL derivation the routes use, so commands point back at this server. */
export function getRequestBaseUrl(req: Request): string {
  const url = new URL(req.url);
  const proto =
    req.headers.get("x-forwarded-proto") || url.protocol.replace(":", "");
  const host =
    req.headers.get("x-forwarded-host") || req.headers.get("host") || url.host;
  return `${proto}://${host}`;
}
