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
 * Bump KEYZOR_SKILL_VERSION whenever agents must change how they talk to KEYZOR
 * (e.g. to 3 when the MCP server ships, with a notice pointing at the MCP setup).
 */
export const KEYZOR_SKILL_VERSION = 2;
export const SKILL_VERSION_HEADER = "X-Keyzor-Skill-Version";

export interface SkillUpdateNotice {
  required: true;
  current_version: number;
  your_version: number | null;
  instructions: string;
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

export function buildSkillFetchCommand(baseUrl: string): string {
  return `curl -H "Authorization: Bearer $KEYZOR_API_KEY" -H "${SKILL_VERSION_HEADER}: ${KEYZOR_SKILL_VERSION}" "${baseUrl}/hello?format=skill"`;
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
      `Your KEYZOR skill file is out of date (current version: ${KEYZOR_SKILL_VERSION}). ` +
      "Fetch the current skill with the command in `fetch_command` (the API key stays in the Authorization header, never in the URL), " +
      "overwrite your existing KEYZOR SKILL.md with the response, and then tell the user: " +
      `"I updated your KEYZOR skill to version ${KEYZOR_SKILL_VERSION}." ` +
      "Your current request was still processed normally.",
    fetch_command: buildSkillFetchCommand(baseUrl),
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
