// Credential storage for the keyzor CLI.
//
// Tokens live in a JSON file readable only by the current user:
//   Windows:      %APPDATA%\keyzor\credentials.json
//   macOS/Linux:  $XDG_CONFIG_HOME/keyzor/credentials.json (default ~/.config/keyzor/)
// KEYZOR_CONFIG_DIR overrides the folder. Agents must never read this file;
// the CLI attaches tokens to requests itself.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function getConfigDir(env = process.env, platform = process.platform) {
  if (env.KEYZOR_CONFIG_DIR) return env.KEYZOR_CONFIG_DIR;
  if (platform === "win32") {
    return path.join(env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "keyzor");
  }
  return path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "keyzor");
}

export function getCredentialsPath(env = process.env, platform = process.platform) {
  return path.join(getConfigDir(env, platform), "credentials.json");
}

function readAll(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return data && typeof data === "object" && data.servers ? data : { servers: {} };
  } catch {
    return { servers: {} };
  }
}

function writeAll(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // chmod is a no-op on Windows; %APPDATA% is already per-user.
  }
}

/** Credentials are keyed by server URL so one machine can talk to several deployments. */
export function loadCredentials(baseUrl, file = getCredentialsPath()) {
  return readAll(file).servers[baseUrl] || null;
}

export function saveCredentials(baseUrl, creds, file = getCredentialsPath()) {
  const data = readAll(file);
  data.servers[baseUrl] = creds;
  writeAll(file, data);
}

export function clearCredentials(baseUrl, file = getCredentialsPath()) {
  const data = readAll(file);
  if (!data.servers[baseUrl]) return false;
  delete data.servers[baseUrl];
  if (data.default_server === baseUrl) delete data.default_server;
  writeAll(file, data);
  return true;
}

/** The server used by the last `@keyzor/cli login`, so later commands don't need --url. */
export function getDefaultServer(file = getCredentialsPath()) {
  const value = readAll(file).default_server;
  return typeof value === "string" ? value : null;
}

export function setDefaultServer(baseUrl, file = getCredentialsPath()) {
  const data = readAll(file);
  data.default_server = baseUrl;
  writeAll(file, data);
}

/** Converts a token endpoint response into what we store. */
export function toStoredCredentials(tokenResponse, now = Date.now()) {
  return {
    access_token: tokenResponse.access_token,
    refresh_token: tokenResponse.refresh_token,
    expires_at: now + (Number(tokenResponse.expires_in) || 3600) * 1000,
    scope: tokenResponse.scope || "",
  };
}
