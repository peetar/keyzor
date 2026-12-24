/**
 * Redirect URI rules (spec §4.3 trust tiers, RFC 8252 §7.3).
 */
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

function parse(uri: string): URL | null {
  try {
    return new URL(uri);
  } catch {
    return null;
  }
}

/** http://127.0.0.1:*, http://localhost:*, http://[::1]:* (no fragment). */
export function isLoopbackRedirectUri(uri: string): boolean {
  const u = parse(uri);
  return Boolean(u && u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname) && !u.hash);
}

/**
 * Hosted callbacks a self-registered client may use besides loopback, matched
 * exactly. Google publishes these two for Antigravity (older IDE versions and
 * Remote Agents self-register): https://antigravity.google/docs/build-mcp-servers/
 * Only add addresses whose owner documents them: anyone can register a client
 * that uses one, so sign-in codes sent there must be safe with that owner.
 */
const HOSTED_SELF_REGISTERED_REDIRECT_URIS = new Set([
  "https://antigravity.google/oauth-callback",
  "https://antigravity.google.com/oauth/callback",
]);

export function isAllowedSelfRegisteredRedirectUri(uri: string): boolean {
  return isLoopbackRedirectUri(uri) || HOSTED_SELF_REGISTERED_REDIRECT_URIS.has(uri);
}

/** https on exactly the given hostname (no fragment). */
export function isHttpsRedirectOnHost(uri: string, hostname: string): boolean {
  const u = parse(uri);
  return Boolean(u && u.protocol === "https:" && u.hostname === hostname && !u.hash);
}

/**
 * Exact string match, except loopback URIs may use any port (native apps pick
 * a free port at runtime). Scheme, host, path, and query must still match.
 */
export function redirectUriMatches(registered: string, presented: string): boolean {
  if (registered === presented) return true;
  if (!isLoopbackRedirectUri(registered) || !isLoopbackRedirectUri(presented)) return false;
  const r = parse(registered)!;
  const p = parse(presented)!;
  return (
    r.protocol === p.protocol &&
    r.hostname === p.hostname &&
    r.pathname === p.pathname &&
    r.search === p.search
  );
}

export function findMatchingRedirectUri(registered: string[], presented: string): boolean {
  return registered.some((r) => redirectUriMatches(r, presented));
}
