// OAuth for the keyzor CLI: device authorization grant (RFC 8628), refresh, revoke.
import os from "node:os";
import { spawn } from "node:child_process";
import {
  clearCredentials,
  loadCredentials,
  saveCredentials,
  setDefaultServer,
  toStoredCredentials,
} from "./credentials.js";

export const CLIENT_ID = "keyzor-cli";
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

export class CliError extends Error {
  constructor(message, code = "error") {
    super(message);
    this.code = code;
  }
}

async function postForm(url, params, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(params).toString(),
    });
  } catch (err) {
    throw new CliError(`Could not reach ${new URL(url).origin}: ${err.message}`, "network_error");
  }
  let body = {};
  try {
    body = await res.json();
  } catch {
    // non-JSON error page
  }
  return { status: res.status, body };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function openBrowser(url) {
  try {
    const cmd =
      process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : process.platform === "darwin"
          ? ["open", [url]]
          : ["xdg-open", [url]];
    const child = spawn(cmd[0], cmd[1], { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // No browser available (SSH, CI): the user opens the URL manually.
  }
}

/**
 * Runs the device flow. Instructions go to `log` (stderr) so stdout stays
 * machine-readable JSON for agents.
 */
export async function deviceLogin({
  baseUrl,
  deviceName = os.hostname(),
  browser = true,
  log = (m) => process.stderr.write(m + "\n"),
  fetchImpl = fetch,
  sleepImpl = sleep,
}) {
  const start = await postForm(
    `${baseUrl}/oauth/device_authorization`,
    { client_id: CLIENT_ID, device_name: deviceName },
    fetchImpl
  );
  if (start.status !== 200 || !start.body.device_code) {
    throw new CliError(start.body.error_description || `Device authorization failed (HTTP ${start.status}).`, start.body.error);
  }
  const { device_code, user_code, verification_uri, verification_uri_complete, expires_in } = start.body;
  let interval = Number(start.body.interval) || 5;

  log("");
  log(`To connect this device, open  ${verification_uri}`);
  log(`and confirm this code:        ${user_code}`);
  log("");
  log("Only approve it if you just ran this command yourself.");
  if (browser && verification_uri_complete) openBrowser(verification_uri_complete);
  log("Waiting for approval in the browser…");

  const deadline = Date.now() + (Number(expires_in) || 600) * 1000;
  while (Date.now() < deadline) {
    await sleepImpl(interval * 1000);
    const res = await postForm(
      `${baseUrl}/oauth/token`,
      { grant_type: DEVICE_GRANT, device_code, client_id: CLIENT_ID },
      fetchImpl
    );
    if (res.status === 200 && res.body.access_token) {
      saveCredentials(baseUrl, toStoredCredentials(res.body));
      setDefaultServer(baseUrl);
      return res.body;
    }
    switch (res.body.error) {
      case "authorization_pending":
        continue;
      case "slow_down":
        interval += 5;
        continue;
      case "access_denied":
        throw new CliError("The connection was declined in the browser.", "access_denied");
      case "expired_token":
        throw new CliError("The code expired before it was approved. Run `npx @keyzor/cli login` again.", "expired_token");
      case "too_many_requests":
        interval += 5;
        continue;
      default:
        throw new CliError(res.body.error_description || `Login failed (HTTP ${res.status}).`, res.body.error);
    }
  }
  throw new CliError("The code expired before it was approved. Run `npx @keyzor/cli login` again.", "expired_token");
}

/** Returns a valid access token, refreshing it when it expires within a minute. */
export async function getAccessToken(baseUrl, { force = false, fetchImpl = fetch } = {}) {
  const creds = loadCredentials(baseUrl);
  if (!creds) throw new CliError("Not logged in. Run `npx @keyzor/cli login` first.", "not_logged_in");
  if (!force && creds.access_token && creds.expires_at - Date.now() > 60_000) return creds.access_token;

  const res = await postForm(
    `${baseUrl}/oauth/token`,
    { grant_type: "refresh_token", refresh_token: creds.refresh_token, client_id: CLIENT_ID },
    fetchImpl
  );
  if (res.status === 200 && res.body.access_token) {
    saveCredentials(baseUrl, toStoredCredentials(res.body));
    return res.body.access_token;
  }
  if (res.body.error === "invalid_grant") {
    clearCredentials(baseUrl);
    throw new CliError("This device's KEYZOR connection ended (revoked or expired). Run `npx @keyzor/cli login` again.", "not_logged_in");
  }
  throw new CliError(res.body.error_description || `Token refresh failed (HTTP ${res.status}).`, res.body.error);
}

/** Revokes the refresh token (which ends this device's connection) and forgets it locally. */
export async function logout(baseUrl, { fetchImpl = fetch } = {}) {
  const creds = loadCredentials(baseUrl);
  if (!creds) return { logged_out: false, message: "Not logged in." };
  try {
    await postForm(`${baseUrl}/oauth/revoke`, { token: creds.refresh_token, client_id: CLIENT_ID }, fetchImpl);
  } catch {
    // Still forget the local copy if the server is unreachable.
  }
  clearCredentials(baseUrl);
  return { logged_out: true };
}
