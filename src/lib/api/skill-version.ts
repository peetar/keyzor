/**
 * Skill versioning lets installed agent skills update themselves.
 *
 * Current skills send `X-Keyzor-Skill-Version: <n>` on every request. A request
 * that authenticates with a Bearer key but reports an older version (or none at
 * all, meaning a skill from before versioning) gets a `skill_update` notice in its
 * `agent_guidance`, telling the agent to re-fetch the skill and tell the user.
 *
 * The notice text is fixed: it is built only from constants and the server's own
 * base URL, never from anything else in the request.
 *
 * Bump KEYZOR_SKILL_VERSION whenever agents must change how they talk to KEYZOR.
 *
 * v3 (agent auth v2, Phase 2): agents connect through the MCP server with a
 * browser sign-in. Legacy API-key skills stay at v2 and keep working, but every
 * key request now carries a notice asking the agent to have the user connect
 * through MCP.
 */
export const KEYZOR_SKILL_VERSION = 3;
/** Version written into the legacy API-key skill. Always below KEYZOR_SKILL_VERSION so key agents see the migration notice. */
export const LEGACY_KEY_SKILL_VERSION = 2;
export const SKILL_VERSION_HEADER = "X-Keyzor-Skill-Version";

export interface SkillUpdateNotice {
  required: true;
  current_version: number;
  your_version: number | null;
  instructions: string;
  /** Command to show the user: connects their agent through MCP (no secret). */
  connect_command: string;
  /** Fetches the current, secret-free skill. Run it only after MCP tools are available. */
  fetch_command: string;
}

/** Version the caller's skill reported, or null if it sent none (pre-versioning skill). */
export function readSkillVersion(req: Request): number | null {
  const raw = req.headers.get(SKILL_VERSION_HEADER);
  if (!raw) return null;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function isBearerRequest(req: Request): boolean {
  return /^Bearer\s+\S+/i.test(req.headers.get("authorization") || "");
}

/** Fetches the legacy API-key skill (key in the header, never the URL). */
export function buildSkillFetchCommand(baseUrl: string): string {
  return `curl -H "Authorization: Bearer $KEYZOR_API_KEY" -H "${SKILL_VERSION_HEADER}: ${LEGACY_KEY_SKILL_VERSION}" "${baseUrl}/hello?format=skill"`;
}

/** Fetches the current MCP-based skill. Public: no key involved. */
export function buildPublicSkillFetchCommand(baseUrl: string): string {
  return `curl -s "${baseUrl}/hello?format=skill"`;
}

export function buildMcpConnectCommand(baseUrl: string): string {
  return `claude mcp add --transport http keyzor ${baseUrl}/mcp`;
}

/**
 * Returns a notice for agent (Bearer) requests whose skill is older than the
 * current version; null for up-to-date skills and for browser sessions.
 */
export function buildSkillUpdateNotice(
  req: Request,
  baseUrl: string
): SkillUpdateNotice | null {
  if (!isBearerRequest(req)) return null;
  const reported = readSkillVersion(req);
  if (reported !== null && reported >= KEYZOR_SKILL_VERSION) return null;

  return {
    required: true,
    current_version: KEYZOR_SKILL_VERSION,
    your_version: reported,
    instructions:
      "KEYZOR now connects agents with a browser sign-in instead of API keys. Your current request was processed normally and your API key keeps working for now. " +
      "Once per session at most, tell the user: \"KEYZOR has a more secure way to connect me: no API key to store, limited to the projects you pick, and revocable any time. " +
      "To switch, run the command below (Gemini CLI and Cursor setup is under the Agents button in KEYZOR) and approve it in your browser.\" Show them `connect_command`. " +
      "After the user has connected and the KEYZOR MCP tools are available to you (try the whoami tool), replace your KEYZOR SKILL.md with the output of `fetch_command` (no API key needed), " +
      "stop using KEYZOR_API_KEY, and suggest the user delete it from .env.local. Until then, keep using your current skill.",
    connect_command: buildMcpConnectCommand(baseUrl),
    fetch_command: buildPublicSkillFetchCommand(baseUrl),
  };
}

/** Same base-URL derivation the routes use, so the fetch command points back at this server. */
export function getRequestBaseUrl(req: Request): string {
  const url = new URL(req.url);
  const proto =
    req.headers.get("x-forwarded-proto") || url.protocol.replace(":", "");
  const host =
    req.headers.get("x-forwarded-host") || req.headers.get("host") || url.host;
  return `${proto}://${host}`;
}
