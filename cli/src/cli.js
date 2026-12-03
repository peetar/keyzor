// keyzor CLI entry point: argument parsing and command dispatch.
import fs from "node:fs";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getCredentialsPath, getDefaultServer, loadCredentials } from "./credentials.js";
import { callTool, listTools } from "./mcp.js";
import { CliError, deviceLogin, logout } from "./oauth.js";

export const DEFAULT_BASE_URL = "https://keyzor.vercel.app";

const HELP = `keyzor — connect agents and scripts to KEYZOR without API keys

Usage: npx @keyzor/cli <command> [options]   (or keyzor, if installed globally)

Account
  login [--no-browser] [--device-name NAME]   Sign in through your browser (device code)
  logout                                     End this device's connection
  whoami                                     Who this device acts as, and its permissions

Projects
  project list
  project get <project>
  project create <name> [--description TEXT]

Features
  feature list --project <project>
  feature get <feature> [--project <project>]
  feature create --project <project> --title TEXT [field options]
  feature update <feature> [field options]
  feature advance <feature> [--notes TEXT]
  feature return <feature> [--notes TEXT]
  feature complete <feature> [--notes TEXT]
  feature reopen <feature> [--notes TEXT]

Links and docs
  link attach <feature> --label TEXT --url URL [--type pr|design_doc|staging|prototype|other]
  doc attach <file.md> --feature <feature> [--label TEXT]
  doc get <doc-id>

Other
  tools                                      List the tools this connection may use
  call <tool> [--json '{"arg":"value"}']     Call any KEYZOR tool directly

Field options: --title --summary --owner --target-date --expected-date
               --priority low|medium|high|critical --stage NAME --status TEXT --notes TEXT

Global: --url URL (or KEYZOR_URL; default: the server you last logged in to,
        else ${DEFAULT_BASE_URL})  --pretty  --help  --version

Output is JSON on stdout. Messages go to stderr. Credentials are stored in
your user config folder; agents must never read that file.`;

const BOOLEAN_FLAGS = new Set(["pretty", "help", "version", "no-browser"]);

/** Splits argv into positionals and --flags (supports --flag value and --flag=value). */
export function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
      if (eq !== -1) flags[name] = arg.slice(eq + 1);
      else if (BOOLEAN_FLAGS.has(name)) flags[name] = true;
      else {
        const value = argv[i + 1];
        if (value === undefined || value.startsWith("--")) throw new CliError(`--${name} needs a value.`, "usage");
        flags[name] = value;
        i++;
      }
    } else if (arg === "-h") {
      flags.help = true;
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

const FIELD_FLAGS = {
  title: "title",
  summary: "summary",
  owner: "currentOwner",
  "target-date": "targetDate",
  "expected-date": "expectedDate",
  priority: "priority",
  stage: "stageName",
  status: "status",
  notes: "notes",
};

export function featureFieldArgs(flags) {
  const out = {};
  for (const [flag, field] of Object.entries(FIELD_FLAGS)) {
    if (typeof flags[flag] === "string") out[field] = flags[flag];
  }
  return out;
}

function need(value, what) {
  if (!value) throw new CliError(`Missing ${what}. Run \`keyzor --help\`.`, "usage");
  return value;
}

/** Maps a parsed command line to a { tool, args } call, or a local action. */
export function planCommand({ positionals, flags }) {
  const [group, sub, target] = positionals;
  const project = flags.project;

  switch (group) {
    case "login":
      return { local: "login" };
    case "logout":
      return { local: "logout" };
    case "tools":
      return { local: "tools" };
    case "whoami":
      return { tool: "whoami", args: {} };
    case "call": {
      let args = {};
      if (flags.json) {
        try {
          args = JSON.parse(flags.json);
        } catch {
          throw new CliError("--json must be valid JSON.", "usage");
        }
      }
      return { tool: need(sub, "tool name"), args };
    }
    case "project":
      if (sub === "list") return { tool: "list_projects", args: {} };
      if (sub === "get") return { tool: "get_project", args: { project: need(target, "<project>") } };
      if (sub === "create") {
        return {
          tool: "create_project",
          args: { name: need(target, "<name>"), ...(flags.description ? { description: flags.description } : {}) },
        };
      }
      break;
    case "feature": {
      const withProject = (args) => (project ? { ...args, project } : args);
      if (sub === "list") return { tool: "list_features", args: { project: need(project, "--project") } };
      if (sub === "get") return { tool: "get_feature", args: withProject({ feature: need(target, "<feature>") }) };
      if (sub === "create") {
        const fields = featureFieldArgs(flags);
        need(fields.title, "--title");
        return { tool: "create_feature", args: { project: need(project, "--project"), ...fields } };
      }
      if (sub === "update") {
        const fields = featureFieldArgs(flags);
        const args = withProject({ feature: need(target, "<feature>"), ...fields });
        if (fields.stageName) args.action = "set_stage";
        return { tool: "update_feature", args };
      }
      const actions = { advance: "advance", return: "return", complete: "complete_feature", reopen: "reopen" };
      if (sub in actions) {
        const args = withProject({ feature: need(target, "<feature>"), action: actions[sub] });
        if (flags.notes) args.notes = flags.notes;
        return { tool: "update_feature", args };
      }
      break;
    }
    case "link":
      if (sub === "attach") {
        return {
          tool: "attach_link",
          args: {
            feature: need(target, "<feature>"),
            label: need(flags.label, "--label"),
            url: need(flags.url, "--url"),
            ...(flags.type ? { linkType: flags.type } : {}),
            ...(project ? { project } : {}),
          },
        };
      }
      break;
    case "doc":
      if (sub === "attach") {
        const file = need(target, "<file>");
        let content;
        try {
          content = fs.readFileSync(file, "utf8");
        } catch (err) {
          throw new CliError(`Could not read ${file}: ${err.message}`, "usage");
        }
        return {
          tool: "upload_doc",
          args: {
            feature: need(flags.feature, "--feature"),
            filename: path.basename(file),
            content,
            ...(flags.label ? { label: flags.label } : {}),
            ...(project ? { project } : {}),
          },
        };
      }
      if (sub === "get") return { tool: "get_doc", args: { doc_id: need(target, "<doc-id>") } };
      break;
  }
  throw new CliError(`Unknown command: ${positionals.join(" ") || "(none)"}. Run \`keyzor --help\`.`, "usage");
}

function readVersion() {
  try {
    const pkgPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json");
    return JSON.parse(readFileSync(pkgPath, "utf8")).version;
  } catch {
    return "unknown";
  }
}

export function resolveBaseUrl(flags, env = process.env, savedDefault = getDefaultServer()) {
  const raw = (typeof flags.url === "string" && flags.url) || env.KEYZOR_URL || savedDefault || DEFAULT_BASE_URL;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new CliError(`Invalid --url: ${raw}`, "usage");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new CliError("KEYZOR URL must use https (http is allowed only for localhost).", "usage");
  }
  return url.origin;
}

export async function main(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  let pretty = false;
  const print = (value) => stdout.write(JSON.stringify(value, null, pretty ? 2 : 0) + "\n");
  try {
    const parsed = parseArgs(argv);
    pretty = Boolean(parsed.flags.pretty);
    if (parsed.flags.version) {
      print({ version: readVersion() });
      return 0;
    }
    if (parsed.flags.help || parsed.positionals.length === 0) {
      stderr.write(HELP + "\n");
      return parsed.flags.help ? 0 : 1;
    }
    const baseUrl = resolveBaseUrl(parsed.flags);
    const plan = planCommand(parsed);

    if (plan.local === "login") {
      await deviceLogin({
        baseUrl,
        browser: !parsed.flags["no-browser"],
        ...(parsed.flags["device-name"] ? { deviceName: parsed.flags["device-name"] } : {}),
        log: (m) => stderr.write(m + "\n"),
      });
      const me = await callTool(baseUrl, "whoami");
      stderr.write(`Connected as ${me.user}.\n`);
      print({ logged_in: true, server: baseUrl, ...me, credentials_file: getCredentialsPath() });
      return 0;
    }
    if (plan.local === "logout") {
      print({ server: baseUrl, ...(await logout(baseUrl)) });
      return 0;
    }
    if (plan.local === "tools") {
      const tools = await listTools(baseUrl);
      print({ tools: tools.map((t) => ({ name: t.name, description: t.description })) });
      return 0;
    }

    if (!loadCredentials(baseUrl)) {
      throw new CliError("Not logged in. Ask the user to run `npx @keyzor/cli login` in their terminal.", "not_logged_in");
    }
    print(await callTool(baseUrl, plan.tool, plan.args));
    return 0;
  } catch (err) {
    const code = err instanceof CliError ? err.code : "error";
    const message = err instanceof Error ? err.message : String(err);
    stderr.write(`keyzor: ${message}\n`);
    print({ error: code, message });
    return code === "usage" ? 2 : 1;
  }
}
