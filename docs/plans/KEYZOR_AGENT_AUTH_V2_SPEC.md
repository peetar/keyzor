# KEYZOR — Agent Authentication & Configuration v2

**Status:** Phases 0–4 implemented; `@keyzor/cli` published to npm; all open questions decided · **Date:** 2026-12-03 · **Owner:** Peter Trice

## 1. Problem

Today a signed-in user clicks **Agent Skill (/hello)**, generates a `kz_live_…` key, and pastes a block of text (or the key itself) into Claude Code, Gemini, Cursor, etc. That design leaks the secret in several ways:

| Leak | Where it happens |
| :--- | :--- |
| Key lands in the agent's conversation history | The user pastes it, or the agent reads `.env.local` to build `curl` commands (the generated skill tells it to). |
| Key in URLs | `GET /hello?key=kz_live_…` ([src/app/hello/route.ts:28](../../src/app/hello/route.ts)) puts the key in server/Vercel access logs, proxies, and shell history. |
| Key never expires | `api_keys` has no expiry; a leaked key works until someone notices and revokes it. |
| Key is all-powerful | A key carries the user's full rights on every project, including owner-only actions (rename, delete, invites). |
| Attribution can be spoofed | API routes accept `body.actorName` / `body.actorType`, so any caller can write any name into the audit log. |
| Hardcoded secret fallback | `AUTH_SECRET` falls back to a string committed to the repo ([src/auth.ts](../../src/auth.ts), [src/lib/crypto.ts](../../src/lib/crypto.ts)), which would also make share-link encryption forgeable. |

The underlying question: **a user is authenticated in the Keyzor web app and wants their local agent to "act as" them.** This is *delegated authorization*, the same problem `gh auth login`, `gcloud auth login`, and Claude Code's own login solve.

## 2. Goals & Non-Goals

**Goals**
1. No Keyzor secret ever appears in an agent's conversation, prompt, skill file, repo, or URL.
2. The user approves each agent in the browser where they're already logged in. No copy-pasting.
3. Agent credentials are **scoped** (chosen projects, limited actions), **short-lived**, **individually revocable**, and **attributed** ("Peter via Claude Code on peter-laptop").
4. One setup command per agent, using that agent's native connection mechanism.
5. `/hello` and the skill file stay public documentation that grants no access.

**Non-Goals (v2)**
- Org/enterprise SSO, SCIM.
- Fine-grained per-feature permissions.
- Agents acting autonomously with no human user behind them (CI pipelines, deploy bots). **Deferred to v3 (decided 2026-12-02).** v3 candidates are project-owned bot tokens and GitHub OIDC trust; both fit the v2 tables (a bot is a grant owned by a project, with no refresh token). User tokens can't stand in for this: refresh rotation means a CI job's stored token is revoked after its first refresh.

## 3. Decision Summary

| Decision | Choice |
| :--- | :--- |
| Primary agent integration | **Remote MCP server** at `/mcp` (Streamable HTTP transport) |
| Agent authorization | **OAuth 2.1** authorization-code + PKCE, per the MCP authorization spec |
| Fallback for non-MCP agents/scripts | **OAuth Device Authorization Grant** (RFC 8628) via a small `keyzor` CLI |
| Who runs the authorization server | **Keyzor itself**, built in-house on top of the existing Auth.js session (see §10 for the build-vs-buy trade-off) |
| Token format | **Opaque**, random, stored as SHA-256 hashes, checked against the DB on every request (immediate revocation) |
| Existing `kz_live_` keys | Phased out (§9) |

### Why the agent authenticates at *first use*, not at "learning" time

Reading `/hello` or the skill is documentation and needs no auth. Auth is triggered the first time the agent calls a Keyzor tool: the MCP client gets a `401`, discovers the authorization server, and opens the user's browser. The model never sees a token. The agent host (Claude Code, Cursor, …) stores it in its own credential store and attaches it to requests.

## 4. User Flows

### 4.1 MCP agents (Claude Code, Cursor, Gemini CLI, Windsurf, Antigravity)

```
claude mcp add --transport http keyzor https://keyzor.vercel.app/mcp
```

1. The agent calls a tool. `/mcp` returns `401` with
   `WWW-Authenticate: Bearer resource_metadata="https://keyzor.vercel.app/.well-known/oauth-protected-resource"`.
2. The client fetches protected-resource metadata (RFC 9728), then authorization-server metadata (RFC 8414).
3. The client identifies itself, preferably with a **Client ID Metadata Document** (an HTTPS URL as `client_id`), otherwise through **Dynamic Client Registration** (RFC 7591).
4. The client opens the browser to `/oauth/authorize?…&code_challenge=…&resource=https://keyzor.vercel.app/mcp`.
5. If not signed in, the user goes to `/login` and is returned afterwards. They then see the **consent screen** (§4.3).
6. On approval, Keyzor redirects to the client's loopback redirect URI with a one-time code. The client exchanges it at `/oauth/token` for an access token and a refresh token.
7. Tool calls proceed. When the access token expires, the client refreshes it silently.

The user does this **once per agent install**, not once per project.

### 4.2 Device flow (CLI, scripts, agents without MCP)

```
npx @keyzor/cli login
```

```
To connect this device, open  https://keyzor.vercel.app/device
and enter the code:  WDJB-MJHT        (expires in 10 minutes)
```

1. The CLI calls `POST /oauth/device_authorization` and receives `device_code`, `user_code`, `verification_uri`, and `interval`.
2. The user opens `/device` (already logged in), confirms the code shown matches, and sees the same consent screen. To counter device-code phishing ("enter this code to verify your account"), `/device` states plainly *"Only enter a code you just got in your own terminal. Keyzor will never ask you to enter a code sent by someone else."* It also shows the requesting app and the coarse location the request came from.
3. The CLI polls `POST /oauth/token` (`grant_type=urn:ietf:params:oauth:grant-type:device_code`) and receives tokens.
4. Tokens are written to `~/.config/keyzor/credentials.json` (mode `0600`; `%APPDATA%\keyzor\` on Windows). This is **outside any repo**.
5. The agent runs `keyzor feature advance <id>`, `keyzor doc attach ./design.md --feature <id>`, etc. The CLI attaches the token itself, so the agent never handles it.

The skill file for non-MCP agents tells the agent to use the CLI and **never read the credentials file**.

### 4.3 Consent screen (`/oauth/authorize` and `/device`)

```
┌──────────────────────────────────────────────────────────────┐
│  Connect an agent to your Keyzor account                     │
│                                                              │
│  "Claude Code"   ⚠ name provided by the app, not verified    │
│  Redirects to: http://127.0.0.1  ·  Device: peter-laptop     │
│                                                              │
│  It will be able to act as Peter Trice to:                   │
│   ✓ Read projects, features, and docs                        │
│   ✓ Create and update features, stages, links, and docs      │
│   ☐ Create new projects                                      │
│                                                              │
│  On these projects:                                          │
│   ◉ Selected projects   ○ All current and future projects    │
│     ☑ keyzor     ☑ onehealth-portal     ☐ side-project       │
│                                                              │
│  Agent name in the activity log: [ Claude Code (peter-laptop) ]│
│                                                              │
│              [ Cancel ]            [ Connect agent ]         │
└──────────────────────────────────────────────────────────────┘
```

- **Default project selection (decided):** only the project the user started from is pre-selected. When the user clicks **Connect a new agent** in a project's Agents panel (§4.5), Keyzor records that project on the user record for 15 minutes (`users.pending_connect_project_id` / `pending_connect_expires_at`). A consent request arriving in that window pre-selects it, and the hint is cleared on use. If there's no hint and the user has exactly one project, that project is pre-selected. Otherwise nothing is pre-selected and the user must pick at least one project. "All current and future projects" is available but never the default. The setup command is the same for every project, so the same agent never registers as two different connections.
- **Reconnecting:** when the same user approves the same client again (e.g. after expiry), the existing grant is updated in place instead of creating a new one. The consent screen is pre-filled with the grant's previous projects, scopes, and label. The grant keeps its activity history and gets a fresh 1-year expiry.
- The consent POST requires the Auth.js session plus an anti-CSRF token. The page sends `Content-Security-Policy: frame-ancestors 'none'` to prevent clickjacking.
- **Client trust tiers (decided 2026-12-02):**

  | Client type | Redirect URIs allowed | Shown on consent |
  | :--- | :--- | :--- |
  | Self-registered (DCR), unknown | **Loopback** (`http://127.0.0.1:*`, `http://localhost:*`), or one of Antigravity's two published callbacks, matched exactly | Name + "⚠ name provided by the app, not verified" |
  | Client ID Metadata Document (`client_id` is an `https://` URL) | Loopback, or `https` URIs on the same domain as the `client_id` URL | Name + "from <domain>" |
  | Known domain, or manually approved by a Keyzor admin | As registered | Name + "✓ verified" badge |

  Loopback-only for unknown clients defeats link phishing: a malicious consent link can only deliver the code to the victim's own machine, never to the attacker. Every local agent (Claude Code, Gemini CLI, Cursor, Windsurf, Antigravity, the Keyzor CLI) works unchanged. Hosted web agents need a metadata URL or manual approval. The "known domains" list starts empty and is only used for the badge.
  **Antigravity (added 2026-12-23):** current versions use Google's metadata document, which the second row already covers. IDE versions before 2.6.0 and Remote Agents self-register instead, with `https://antigravity.google/oauth-callback` or `https://antigravity.google.com/oauth/callback`. Those two are allowlisted in `redirect-uris.ts`. Codes sent there reach Google, not whoever made the link. Add another address only when its owner documents it.
- **Personal project checkbox (added 2026-12-23):** people who own no KPP are offered "Create a personal project for me", ticked only if they have no projects at all. It creates a KPP called "Personal" and adds it to this grant, so a new user's first reminder works right away.
- The user can edit the display label. It is stored on the grant and used for attribution.

### 4.4 Connected Agents (account settings)

This replaces the current API-key modal. It's a table of grants:

| Agent | Projects | Permissions | Created | Last used | |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Claude Code (peter-laptop) | keyzor, onehealth-portal | Read, Write | Dec 2 | 3 min ago | **Revoke** |
| keyzor CLI (build-box) | All projects | Read | Nov 30 | 2 days ago | **Revoke** |

Revoking kills every token in that grant immediately. Users can also edit the project list and scopes of an existing grant.

### 4.5 Agents button & first-run nudge (project view)

The current **Agent Skill (/hello)** button becomes an **Agents** button that shows whether the signed-in user has any agent able to update the project they're viewing. It guides new users to set one up without nagging users who don't want one.

**What counts.** "Agents configured" for a project = the signed-in user's grants that are **not revoked** and cover that project (`allProjects = true` or the project is in `agent_grant_projects`). Collaborators' agents are not counted. Legacy `kz_live_` keys aren't project-scoped and are not counted; they appear in the panel under a migration warning until Phase 4 removes them.

**Button states**

| State | Look | Label |
| :--- | :--- | :--- |
| 0 agents on this project | Red-tinted button (red-50 background, red-300 border), red text | `⚠ 0 agents configured` |
| 1+ agents on this project | Normal secondary button, as today | `2 agents configured` |
| 1+ agents, but none used in 30 days | Normal button with an amber dot | `2 agents configured` (tooltip: "No agent activity in 30 days") |

The label always states the count in text, so color is never the only signal (accessibility).

**One-time pop-up**

- **Shown when** all of these are true: the user is signed in, is viewing a project (not the share view or the empty "no projects" state), has 0 agents covering that project, and has never seen the pop-up before.
- **Shown once per user, ever.** It is not shown again per project or per device. Seen-state is stored on the user record (`users.agent_nudge_seen_at`), not in a cookie, so it doesn't come back on a new browser or machine.
- **Content:** a short explanation ("Connect Claude Code, Gemini, Cursor, or the Keyzor CLI so your agent can update this project's flowchart as you work. No API keys to copy."), a **Connect an agent** button that opens the panel's setup section, and **Not now**.
- Either choice, or closing the pop-up, sets `agent_nudge_seen_at`. After that, the red-tinted button is the only reminder.

**Panel (opened by clicking the button)**

```
┌────────────────────────────────────────────────────────────────┐
│  Agents on onehealth-portal                                    │
│                                                                │
│  ● Claude Code (peter-laptop)        Read · Write              │
│    Last used 3 min ago — advanced "Login flow" to Prototype    │
│    Demo                                       [Manage] [Revoke]│
│  ● Gemini CLI (peter-desktop)        Read · Write              │
│    Last used 2 days ago — attached design.md to "Billing v2"   │
│                                               [Manage] [Revoke]│
│                                                                │
│  ▸ Your other agents (not on this project): 1                  │
│      keyzor CLI (build-box) — [Add to this project]            │
│                                                                │
│  ⚠ Legacy API keys: 1 — these will stop working on <date>.     │
│    Connect an agent below to replace them.     [View keys]     │
│                                                                │
│  ─── Connect a new agent ───────────────────────────────────── │
│  [Claude Code] [Gemini CLI] [Cursor] [Other / CLI]             │
│  claude mcp add --transport http keyzor https://…/mcp   [Copy] │
│                                                                │
│  Manage all agents in Account → Connected agents               │
└────────────────────────────────────────────────────────────────┘
```

- Each row shows the grant label (client name + device, from consent), scopes, last-used time, and the **most recent action** that grant took on this project, from `activity_logs.grant_id`.
- Each row also shows **where** the agent was last used ("3 min ago from Seattle, US"), so a credential being used from somewhere unexpected stands out. The location comes from Vercel's request geolocation headers (`x-vercel-ip-city`, `x-vercel-ip-country`), so no third-party lookup is needed. Only the coarse city and country are stored; raw IP addresses are not.
- **Expiry warning:** starting 14 days before a grant's 1-year hard expiry, its row shows "Expires in N days. Reconnect" and the Agents button gets the amber dot.
- **Add to this project** adds the project to an existing grant without re-running OAuth. This is a session-only action by the grant's owner.
- With 0 agents, the panel opens straight to **Connect a new agent**.
- The setup snippets contain no secrets (§8.5).

**Data.** The project page already server-renders the dashboard. It also receives `agentSummary: { count, staleCount, legacyKeyCount, showNudge }` for the current project, so the button renders correctly without a client-side fetch. The panel loads its details from `GET /api/v1/projects/:projectSlug/agents` (session only), which returns the user's grants covering the project, their latest action, and the user's other grants.

## 5. Authorization Model

### 5.1 Scopes

| Scope | Allows |
| :--- | :--- |
| `projects:read` | List and read projects the grant covers |
| `features:read` | Read features, stages, links |
| `features:write` | Create/update features (incl. batch), change stages/owner/dates/status, attach links |
| `docs:read` / `docs:write` | Read / upload hosted Markdown docs |
| `projects:create` | Create new projects. They're automatically added to this grant. |

**Never grantable to agents:** renaming or deleting projects, managing invites, approving access requests, removing collaborators, and managing other grants. These stay session-only in the web app.

The default consent selection is `projects:read features:read features:write docs:read docs:write`.

### 5.2 Effective permission

For every agent request:

```
allowed = user_role_on_project(project) permits action          // existing getProjectPermission()
       AND action's scope ∈ grant.scopes
       AND (grant.allProjects OR project ∈ grant.projects)
       AND grant not revoked AND token not expired
       AND token.audience == this resource (/mcp or /api)
```

Because the user's live project role is checked on every request, **removing a collaborator from a project automatically cuts off their agents** on that project. No extra revocation hook is needed.

### 5.3 Attribution

- The actor is derived **server-side only**: `actor_user_id = token.user_id`, `grant_id = token.grant_id`, display = `"<user name> via <grant label>"`.
- API routes stop honoring `body.actorName` / `body.actorType` for agent and session callers.
- `activity_logs` gains `actor_user_id` and `grant_id` columns, so the UI can link log entries to the user and the agent.

## 6. Tokens

| Token | Prefix | Lifetime | Notes |
| :--- | :--- | :--- | :--- |
| Authorization code | `kzac_` | 60 s, single use | Bound to client, redirect URI, PKCE challenge (S256 only), resource |
| Device code | `kzdc_` | 10 min | `user_code` is 8 chars from an unambiguous alphabet, `XXXX-XXXX` |
| Access token | `kzat_` | 1 hour | Opaque, bound to an audience (`resource`) |
| Refresh token | `kzrt_` | 90 days sliding, never past the grant's hard expiry | **Rotated on every use.** If an already-used refresh token is presented, the whole grant is revoked (reuse detection). |
| Grant (connection) | n/a | Ends after **90 days idle** or **1 year after consent**, whichever comes first (decided 2026-12-02) | `agent_grants.expires_at` = consent time + 1 year. Reconnecting the same client resets it (§4.3). |

- All tokens and codes are ≥ 256 bits of randomness, stored only as SHA-256 hashes (same approach as `hashApiKey`).
- The prefixes let GitHub secret scanning and GitGuardian detect leaks. We should register them with GitHub's partner program, plus a revocation endpoint for scanners.
- Opaque tokens (not JWTs) keep revocation immediate. We already do a DB lookup per request for API keys, so this costs nothing new.

## 7. Data Model

New tables go in `src/db/schema.ts` **and** the runtime DDL in `ensureDatabaseReady()` ([src/db/index.ts](../../src/db/index.ts)).

```typescript
// Registered OAuth clients (from DCR or a fetched Client ID Metadata Document)
export const oauthClients = pgTable("oauth_clients", {
  id: text("id").primaryKey(),                         // client_id (random, or the CIMD URL)
  clientName: text("client_name").notNull(),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
  registrationType: text("registration_type").notNull(), // "dcr" | "cimd" | "first_party"
  verified: boolean("verified").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// A user's approval of one agent install ("Connected agent")
export const agentGrants = pgTable("agent_grants", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  clientId: text("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  label: text("label").notNull(),                      // "Claude Code (peter-laptop)"
  scopes: jsonb("scopes").$type<string[]>().notNull(),
  allProjects: boolean("all_projects").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  lastUsedAt: timestamp("last_used_at"),
  lastUsedLocation: text("last_used_location"),        // coarse "City, Country" only; no raw IPs stored
  expiresAt: timestamp("expires_at").notNull(),        // consent time + 1 year (hard cap)
  revokedAt: timestamp("revoked_at"),
});

export const agentGrantProjects = pgTable("agent_grant_projects", {
  grantId: text("grant_id").notNull().references(() => agentGrants.id, { onDelete: "cascade" }),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
}, (t) => [uniqueIndex("agent_grant_projects_pk").on(t.grantId, t.projectId)]);

// Access + refresh tokens
export const agentTokens = pgTable("agent_tokens", {
  id: text("id").primaryKey(),
  grantId: text("grant_id").notNull().references(() => agentGrants.id, { onDelete: "cascade" }),
  tokenType: text("token_type").notNull(),             // "access" | "refresh"
  tokenHash: text("token_hash").notNull().unique(),
  audience: text("audience").notNull(),                // "<base>/mcp" | "<base>/api"
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),                        // refresh: set on rotation; reuse => revoke grant
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Short-lived pending authorizations (auth codes and device codes)
export const oauthPendingAuthorizations = pgTable("oauth_pending_authorizations", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),                        // "auth_code" | "device"
  codeHash: text("code_hash").notNull().unique(),      // auth code or device_code
  userCode: text("user_code"),                         // device flow only
  clientId: text("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }), // set on approval
  grantId: text("grant_id").references(() => agentGrants.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri"),
  codeChallenge: text("code_challenge"),
  resource: text("resource").notNull(),
  status: text("status").notNull().default("pending"), // pending | approved | denied | consumed
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
```

`users` gets three new nullable columns: `agent_nudge_seen_at TIMESTAMP` for the one-time pop-up (§4.5), and `pending_connect_project_id TEXT REFERENCES projects(id) ON DELETE SET NULL` plus `pending_connect_expires_at TIMESTAMP` for the consent pre-selection hint (§4.3).

`activity_logs` gets two new nullable columns: `actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL` and `grant_id TEXT REFERENCES agent_grants(id) ON DELETE SET NULL`.

Expired rows in `agent_tokens` and `oauth_pending_authorizations` are deleted by a cleanup step at the start of the token endpoint (cheap). A Vercel cron can replace it later.

## 8. Endpoints & Components

### 8.1 New routes

| Route | Purpose |
| :--- | :--- |
| `GET /.well-known/oauth-protected-resource` (and `/mcp` variant) | RFC 9728 metadata: resource identifier, `authorization_servers`, supported scopes |
| `GET /.well-known/oauth-authorization-server` | RFC 8414 metadata: endpoints, `code_challenge_methods_supported: ["S256"]`, grant types, CIMD support flag |
| `POST /oauth/register` | Dynamic Client Registration (RFC 7591). Rate-limited. Loopback redirect URIs (`http://127.0.0.1:*`, `http://localhost:*`) or Antigravity's published callbacks only; see the trust tiers in §4.3. |
| `GET /oauth/authorize` | Validates the request, requires a session, renders the consent page |
| `POST /oauth/authorize` | Consent decision. Creates or updates the grant, issues the auth code, redirects. |
| `POST /oauth/token` | `authorization_code`, `refresh_token`, and `device_code` grants |
| `POST /oauth/revoke` | RFC 7009 token revocation (used by `keyzor logout` and by secret scanners) |
| `POST /oauth/device_authorization` | RFC 8628 device authorization |
| `GET /device` | Code entry + consent page for the device flow |
| `POST /mcp` (+ `GET` for SSE) | MCP server, Streamable HTTP transport |
| `GET/PATCH/DELETE /api/v1/agent-grants[/:id]` | Connected Agents management. **Session only, never callable with an agent token.** |
| `GET /api/v1/projects/:projectSlug/agents` | Agents panel data for one project (§4.5). Session only. |
| `POST /api/v1/user/agent-nudge-seen` | Marks the one-time pop-up as seen. Session only. |

**Routing gotchas**
- `[creator]` is a top-level dynamic segment. Add `oauth`, `device`, `mcp`, `docs`, `well-known`, `connected-agents`, and `account` to `RESERVED_USERNAMES` ([lifecycle-service.ts:333](../../src/lib/services/lifecycle-service.ts)). `docs` is already a live route but isn't reserved today.
- `/login` always redirects to `/` ([src/app/login/page.tsx](../../src/app/login/page.tsx)). It needs a `callbackUrl` parameter, validated as a same-origin relative path, so `/oauth/authorize` and `/device` can send users back after sign-in.

### 8.2 Auth plumbing changes

- `resolveCaller()` ([src/lib/api/auth-helper.ts](../../src/lib/api/auth-helper.ts)) learns `kzat_` tokens and returns:
  ```typescript
  interface ResolvedCaller {
    userId: string;
    authType: "session" | "agent_token" | "legacy_api_key";
    grant?: { id: string; label: string; scopes: string[]; allProjects: boolean; projectIds: string[] };
    displayName: string; // "Peter Trice via Claude Code (peter-laptop)"
  }
  ```
- A new `authorizeProjectAction(caller, projectIdOrSlug, scope)` combines `getProjectPermission()` with the grant checks from §5.2. Every `/api/v1` route switches to it, and owner-only routes reject any non-session caller.
- MCP tool handlers and REST routes share these helpers. Both are thin layers over `lifecycle-service.ts`.

### 8.3 MCP server

Built with `@modelcontextprotocol/sdk` (or Vercel's `mcp-handler` wrapper) as a Next.js route handler.

**Tools** (mirroring the existing REST API):

| Tool | Scope |
| :--- | :--- |
| `whoami`: user, grant label, scopes, projects | none |
| `list_projects`, `get_project` | `projects:read` |
| `list_features`, `get_feature` | `features:read` |
| `create_feature`, `create_features_batch` | `features:write` |
| `update_feature`: stage, action (`advance`/`return`), owner, dates, status, priority, notes | `features:write` |
| `attach_link` | `features:write` |
| `upload_doc`, `get_doc` | `docs:write` / `docs:read` |
| `create_project` | `projects:create` |

- The existing `agent_guidance` envelope (from `buildFeatureGuidance`) is returned alongside each tool result, so agents keep getting next-step hints.
- The proactive behavior rules (the 5 triggers and stage meanings) are shipped as the MCP server's `instructions` field and as an MCP prompt. The downloadable skill file is kept because not every client follows server instructions reliably.

### 8.4 `keyzor` CLI

- Lives in `cli/` in this repo. It has zero runtime dependencies (Node ≥ 18 `fetch`).
- **Distribution (decided 2026-12-02):** the real package is published as **`@keyzor/cli`** under the `@keyzor` npm org (created 2026-12-02), with a `bin` named `keyzor`. A thin unscoped **`keyzor`** package depends on it and re-exports the bin, so users can type `npx keyzor login`. npm may reject the unscoped name at first publish if it's judged too similar to an existing package; if so, `@keyzor/cli` alone is the fallback. **Update 2026-12-03:** npm rejected `keyzor` as too similar to `keytar`, so the wrapper was dropped and the command is `npx @keyzor/cli login`. `@keyzor/cli@0.1.0` was published manually to claim the name; later versions go through the workflow.
- Both packages are published from GitHub Actions with **npm provenance** (trusted publishing), never from a laptop. The npm account uses 2FA.
- Commands: `login`, `logout`, `whoami`, `project list`, `feature list|get|create|update|advance|return`, `link attach`, `doc attach|get`.
- Output defaults to JSON (agent-friendly), with `--pretty` for humans.
- It replaces the Node.js snippet in the current skill that reads `KEYZOR_API_KEY` from `.env.local`.

### 8.5 `/hello` and the skill file

- `/hello` stops accepting `?key=`. It becomes fully public and returns a generic, secret-free skill: setup command per agent, behavior rules, stage meanings, tool list.
- The dashboard's **Agent Skill** button becomes the **Agents** button (§4.5). Its **Connect a new agent** section has copyable one-liners per agent (`claude mcp add …`, Cursor `mcp.json` snippet, `npx @keyzor/cli login`). None of them contain secrets.
- **Skill versioning (built in Phase 0):** skills carry `keyzor_skill_version` and send `X-Keyzor-Skill-Version` on every request. Bearer requests reporting an older version (or none) get a fixed `agent_guidance.skill_update` notice telling the agent to re-fetch its skill and tell the user; `api_keys.last_skill_version` records what each key's agent last reported, and the agent modal shows how many keys are on an outdated skill. **When the MCP server ships, raise `KEYZOR_SKILL_VERSION` to 3** and point the notice at the MCP setup command, so existing key-based agents are told to migrate automatically.
- The project-specific list currently embedded in the skill (project names/slugs) is dropped. The agent calls `list_projects` at runtime instead.

## 9. Rollout Plan

| Phase | Scope | Exit criteria |
| :--- | :--- | :--- |
| **0. Hardening** (do first, small) | Remove `/hello?key=`; fail startup in production if `AUTH_SECRET` is missing; stop trusting `body.actorName`; add `expires_at` to `api_keys` (default 90 days for new keys); only a signed-in session may create keys (an API key can no longer mint more keys); reserve new route names | No secret ever in a URL; no hardcoded secret path in prod |
| **1. Authorization server** | Tables, metadata endpoints, DCR + CIMD, authorize/consent, token, revoke, `/login?callbackUrl`, Connected Agents UI | A test client completes auth-code + PKCE and refresh rotation end to end |
| **2. MCP server** | `/mcp` with the tool set, `resolveCaller` + `authorizeProjectAction` on all routes, attribution columns, Agents button + one-time pop-up + panel (§4.5) | `claude mcp add` → browser consent → tools work; revoke in UI kills access within one request |
| **3. Device flow + CLI** | `/oauth/device_authorization`, `/device`, `cli/` package, non-MCP skill | `npx @keyzor/cli login` works on Windows, macOS, Linux |
| **4. Retire `kz_live_` keys** ✅ (done 2026-12-03, immediate cutover, see notes) | Stop issuing new keys; banner listing remaining keys with last-used dates; email/notice; disable after 30 days. **Before disabling, check for non-interactive use** (e.g. requests from CI user agents or at deploy-like intervals) and contact those users, since CI has no replacement until v3. | `api_keys` empty or all expired; legacy auth path removed from `resolveCaller` |

### Implementation notes (Phase 2, 2026-12-02)

- **MCP server is hand-rolled**, not `@modelcontextprotocol/sdk`: a stateless Streamable HTTP endpoint (`src/app/mcp/route.ts`, `src/lib/mcp/`) that answers with plain JSON (no SSE, no sessions; `GET` returns 405). That fits Vercel serverless and avoids a dependency. It supports protocol versions 2025-03-26, 2025-06-18 and 2025-11-25.
- **Agent tokens are opt-in per route.** `resolveCaller(req, { agentTokens: true })` is passed only on agent-facing routes. Every other route (invites, collaborators, renames, keys, user) rejects `kzat_` tokens by default, so a new admin route is safe even if its author forgets about agents. Project responses for agent callers omit invite codes, collaborators and access requests.
- **Agents button data is fetched client-side** from `GET /api/v1/projects/:id/agents` rather than server-rendered as `agentSummary`, so it follows project switches on the home view. The button shows a neutral "Agents" label until the data loads.
- **Skill v3 and legacy keys.** `KEYZOR_SKILL_VERSION` is 3. `/hello` without a key serves the public MCP skill. The legacy key-based skill is pinned at version 2 (`LEGACY_KEY_SKILL_VERSION`), so every legacy-key request carries a notice asking the agent to have the user connect through MCP (at most once per session). Keys keep working until Phase 4.

### Implementation notes (Phase 3, 2026-12-02)

- **The CLI calls the MCP server**, not the REST API. Its tokens have the `/mcp` audience and each command maps to an MCP tool (`keyzor feature advance` → `update_feature`), so the CLI gets every tool and the same permission checks without duplicating REST routes. `keyzor call <tool> --json …` reaches any tool directly.
- **Device flow is first-party only.** `/oauth/device_authorization` accepts only the `keyzor-cli` client (created on first use, `registration_type = 'first_party'`, verified). Self-registered clients can't start a device prompt, so they can't pick the app name shown next to "enter this code".
- **One connection per device.** Device approvals always create a new grant (no in-place reconnect), labelled "keyzor CLI (<hostname>)" by default, so a laptop and a build box can be revoked separately.
- **Logout ends the connection.** Revoking a refresh token at `/oauth/revoke` now also revokes the grant when it has no other live refresh token, so `keyzor logout` (or an MCP client clearing its auth) stops counting as a configured agent.
- **Rate limits** are fixed-window counters in Postgres (`oauth_rate_limits`, hashed keys, no raw IPs), so they hold across serverless instances: registration 20/hour/IP, token 300/10 min/IP, device authorization 20/10 min/IP, `/device` code lookups 15/10 min per user and 30 per IP. Device polling uses RFC 8628 `slow_down` (+5 s per early poll). Set `KEYZOR_DISABLE_RATE_LIMITS=1` to turn them off locally.
- **User codes** are 8 consonants (`BCDFGHJKLMNPQRSTVWXZ`, shown `XXXX-XXXX`), stored only as SHA-256 hashes; `verification_uri_complete` pre-fills the code but the user still confirms it on the consent screen.
- **Non-MCP skill** is served at `/hello?format=skill&via=cli`. The MCP skill links to it for agents that can't use MCP.
- **Credentials file:** `%APPDATA%\keyzor\credentials.json` (Windows) or `$XDG_CONFIG_HOME/keyzor/credentials.json` (default `~/.config/keyzor/`), mode 0600, keyed by server URL. The server used at login becomes the default for later commands.
- **Publishing:** `.github/workflows/cli-publish.yml` publishes `@keyzor/cli` with provenance via npm trusted publishing when a `cli-v<version>` tag is pushed. `.github/workflows/cli.yml` runs the CLI tests on Linux, macOS and Windows with Node 18 and 22.


### Implementation notes (Phase 4, 2026-12-03)

- **Immediate cutover instead of a 30-day notice.** Decided by the owner: no one depends on the old keys, and the point was to make sure agents use the new flow. There was no banner, email or grace period.
- **`resolveCaller` accepts only sessions and `kzat_` agent tokens.** Any other bearer, including a `kz_live_` key still present in `api_keys`, resolves to no caller.
- **Retired keys get reconnect instructions, not a bare 401.** `src/middleware.ts` answers any `/api/v1/*` request carrying `Bearer kz_live_…` with `401 {"error": "legacy_api_key_retired", …}` plus `connect_command` (MCP), `cli_login_command` and `fetch_command` (public skill). `/hello` does the same for a header key or the old `?key=` form. `/mcp` keeps its standard OAuth 401. The key is never echoed back.
- **Removed:** `/api/v1/keys`, key generation and the "Legacy API keys" modal in the dashboard, the legacy-key note in the Agents panel, the key-based v2 skill (`generateKeyzorSkillMarkdown`, `LEGACY_KEY_SKILL_VERSION`), and the `skill_update` notice that pointed key agents to MCP.
- **The `api_keys` table is left in place** (no code reads it). It can be dropped later; nothing depends on its rows.

## 10. Build vs. Buy

| | In-house (recommended) | Hosted (WorkOS AuthKit, Stytch Connected Apps, Auth0) |
| :--- | :--- | :--- |
| Work | ~4 endpoints + consent page + 5 tables; standards are well specified | Integration + mapping their users to Keyzor users |
| Fit with current stack | Reuses the Auth.js session and `users` table directly | Second identity system next to Auth.js, or a migration away from it |
| Cost | None | Per-MAU pricing |
| Risk | We own the security of the OAuth code paths, so it needs careful review and tests | Vendor maintains MCP spec compliance as it evolves |

Recommendation: **build in-house**. Keyzor's model (one user, a few scopes, project lists) is small. The riskiest parts (PKCE, code single-use, refresh rotation, redirect-URI validation) are well defined and testable. If MCP auth requirements change faster than we can follow, the endpoints sit behind clean metadata, so we can swap in a vendor later.

## 11. Security Checklist

- [ ] PKCE `S256` required on every authorization-code request; `plain` rejected.
- [ ] Redirect URIs matched exactly, except that loopback URIs may use any port (RFC 8252).
- [ ] Self-registered (DCR) clients rejected if any redirect URI is neither loopback nor allowlisted; CIMD clients' `https` redirect URIs must share the `client_id` URL's domain.
- [ ] `resource` parameter required and validated; tokens rejected at the wrong audience.
- [ ] Auth codes single-use and expire in 60 seconds. Replaying a code revokes the tokens it issued.
- [ ] Refresh token rotation with reuse detection that revokes the whole grant.
- [ ] Consent POST protected by session + CSRF token; `frame-ancestors 'none'` on consent pages.
- [x] Rate limits on `/oauth/register`, `/oauth/token`, device polling (`slow_down`), and `/device` code entry (to stop user-code brute force). *(Phase 3)*
- [ ] `state` passed through untouched; `iss` returned in the authorization response (RFC 9207).
- [ ] Agent tokens can never reach `agent-grants`, invites, collaborator, rename, or delete endpoints.
- [ ] No tokens in logs: redact the `Authorization` header and all `kz*_` prefixes in error logging.
- [ ] Production refuses to start without `AUTH_SECRET`.
- [ ] Automated tests for each item above before Phase 2 ships. The repo has no test setup today, so adding one (e.g. Vitest against PGlite) is part of Phase 1.

## 12. Open Questions

1. ~~**Default project scope.**~~ **Decided 2026-12-02:** pre-select only the originating project; "All current and future projects" is opt-in. See §4.3.
2. ~~**Grant lifetime cap.**~~ **Decided 2026-12-02:** 90 days idle or 1 year hard maximum, with a 14-day expiry warning, last-used location in the panel, and in-place reconnect. See §4.3, §4.5, §6.
3. ~~**Verified clients.**~~ **Decided 2026-12-02:** tiered trust. Unknown self-registered clients are limited to loopback redirects; metadata-URL clients show their domain; a "verified" badge for known or approved clients. See §4.3.
4. ~~**Service accounts.**~~ **Decided 2026-12-02:** deferred to v3. See §2 Non-Goals and the Phase 4 note in §9.
5. ~~**CLI distribution.**~~ **Decided 2026-12-02:** `@keyzor/cli`, published with provenance (the unscoped `keyzor` wrapper was rejected by npm). The `@keyzor` org is created. See §8.4.
