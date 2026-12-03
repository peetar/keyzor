/**
 * Single source of truth for the secret that signs Auth.js sessions and
 * encrypts stakeholder share tokens.
 *
 * - Production: AUTH_SECRET (or NEXTAUTH_SECRET) is required. A missing secret,
 *   or the publicly known development placeholder, throws instead of silently
 *   falling back to a value anyone can read in this repository.
 * - Development: falls back to a fixed placeholder with a one-time warning so
 *   `npm run dev` keeps working with zero configuration.
 */
const DEV_PLACEHOLDER_SECRET = "keyzor-dev-secret-key-change-in-production-32bytes";

let warnedAboutDevFallback = false;

function isProductionRuntime(): boolean {
  // `next build` runs with NODE_ENV=production; don't fail the build itself,
  // only real production requests.
  return (
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  );
}

export function getAuthSecret(): string {
  const configured = (
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    ""
  ).trim();

  if (isProductionRuntime()) {
    if (!configured) {
      throw new Error(
        "AUTH_SECRET is not set. KEYZOR refuses to run in production without it. " +
          "Generate one with `npx auth secret` (or `openssl rand -base64 32`) and set it in your environment."
      );
    }
    if (configured === DEV_PLACEHOLDER_SECRET) {
      throw new Error(
        "AUTH_SECRET is set to the public development placeholder. Generate a real secret for production."
      );
    }
    return configured;
  }

  if (configured) return configured;

  if (!warnedAboutDevFallback) {
    warnedAboutDevFallback = true;
    console.warn(
      "[keyzor] AUTH_SECRET is not set; using the development placeholder. Never deploy like this."
    );
  }
  return DEV_PLACEHOLDER_SECRET;
}
