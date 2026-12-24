/**
 * Agent auth v2 constants. See docs/plans/KEYZOR_AGENT_AUTH_V2_SPEC.md §5–§6.
 */
import { getRequestBaseUrl } from "@/lib/api/skill-version";

export const SCOPE_DESCRIPTIONS = {
  "projects:read": "Read projects, features, stages, and links",
  "features:read": "Read features, stages, and links, and items on personal projects (KPPs)",
  "features:write": "Create and update features, stages, owners, dates, and links, and items on personal projects (KPPs)",
  "docs:read": "Read hosted Markdown docs",
  "docs:write": "Upload hosted Markdown docs",
  "projects:create": "Create new projects",
} as const;

export type AgentScope = keyof typeof SCOPE_DESCRIPTIONS;

export const ALL_AGENT_SCOPES = Object.keys(SCOPE_DESCRIPTIONS) as AgentScope[];

/** Pre-selected on the consent screen. `projects:create` is opt-in. */
export const DEFAULT_AGENT_SCOPES: AgentScope[] = [
  "projects:read",
  "features:read",
  "features:write",
  "docs:read",
  "docs:write",
];

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

export const AUTH_CODE_TTL_MS = 60 * 1000;
export const ACCESS_TOKEN_TTL_MS = 60 * MINUTE;
export const REFRESH_TOKEN_IDLE_MS = 90 * DAY;
export const GRANT_IDLE_MS = 90 * DAY;
export const GRANT_MAX_AGE_MS = 365 * DAY;
export const PENDING_CONNECT_TTL_MS = 15 * MINUTE;
export const CIMD_REFRESH_MS = DAY;
export const DEVICE_CODE_TTL_MS = 10 * MINUTE;
export const DEVICE_POLL_INTERVAL_S = 5;

export const DEVICE_CODE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";

/**
 * First-party public client used by the `keyzor` CLI. Only first-party
 * clients may use the device flow: a device-code prompt shows the app name,
 * and letting arbitrary self-registered apps pick that name would make
 * "enter this code" phishing easier.
 */
export const FIRST_PARTY_CLI_CLIENT_ID = "keyzor-cli";
export const FIRST_PARTY_CLI_CLIENT_NAME = "keyzor CLI";

export const TOKEN_PREFIX = {
  authCode: "kzac_",
  access: "kzat_",
  refresh: "kzrt_",
  deviceCode: "kzdc_",
} as const;

/**
 * Client ID Metadata Document domains shown with a "verified" badge.
 * Starts empty on purpose (spec §4.3): the badge is cosmetic and every
 * unverified client is still constrained by its redirect-URI tier.
 */
export const KNOWN_CLIENT_DOMAINS: string[] = [];

/**
 * Public base URL of this deployment. Set KEYZOR_PUBLIC_URL in production so the
 * issuer and token audiences don't depend on which hostname a request arrived on.
 */
export function getPublicBaseUrl(req: Request): string {
  const configured = process.env.KEYZOR_PUBLIC_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  return getRequestBaseUrl(req).replace(/\/+$/, "");
}

export function getResourceAudiences(baseUrl: string) {
  return { mcp: `${baseUrl}/mcp`, api: `${baseUrl}/api` };
}

export function normalizeResource(resource: string): string {
  return resource.trim().replace(/\/+$/, "");
}

export function isValidResource(resource: string, baseUrl: string): boolean {
  const normalized = normalizeResource(resource);
  const { mcp, api } = getResourceAudiences(baseUrl);
  return normalized === mcp || normalized === api;
}

export function parseScopes(raw: string | null | undefined): AgentScope[] {
  if (!raw || !raw.trim()) return [...DEFAULT_AGENT_SCOPES];
  const requested = raw
    .split(/\s+/)
    .filter((s): s is AgentScope => (ALL_AGENT_SCOPES as string[]).includes(s));
  return requested.length > 0 ? Array.from(new Set(requested)) : [...DEFAULT_AGENT_SCOPES];
}

/** Same as getPublicBaseUrl, for server components and actions (no Request object). */
export function getPublicBaseUrlFromHeaders(h: Headers): string {
  const configured = process.env.KEYZOR_PUBLIC_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const host = h.get("x-forwarded-host") || h.get("host") || "localhost:3000";
  const proto = h.get("x-forwarded-proto") || (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  return `${proto}://${host}`.replace(/\/+$/, "");
}

/** Only same-origin relative paths may be used as post-login destinations. */
export function sanitizeCallbackUrl(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\") || /[\r\n]/.test(raw)) return "/";
  return raw.slice(0, 2048);
}
