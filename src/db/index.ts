import path from "path";
import fs from "fs";
import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { sql, eq } from "drizzle-orm";
import * as schema from "./schema";

type DrizzleInstance = ReturnType<typeof drizzlePglite<typeof schema>>;

const globalForDb = globalThis as unknown as {
  __keyzorPglite?: PGlite;
  __keyzorDb?: DrizzleInstance;
  __keyzorInitPromise?: Promise<void>;
};

export const DEFAULT_USER_ID = "usr_architect_peter";

function getOrCreateDbInstance(): DrizzleInstance {
  if (globalForDb.__keyzorDb) {
    return globalForDb.__keyzorDb;
  }

  const dbUrl = process.env.DATABASE_URL?.trim();

  if (
    dbUrl &&
    (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://"))
  ) {
    const client = neon(dbUrl);
    globalForDb.__keyzorDb = drizzleNeon(client, {
      schema,
    }) as unknown as DrizzleInstance;
    return globalForDb.__keyzorDb;
  }

  if (!globalForDb.__keyzorPglite && process.env.KEYZOR_PGLITE_IN_MEMORY === "1") {
    // Tests: a throwaway in-memory database, never the local dev data directory
    globalForDb.__keyzorPglite = new PGlite();
  }

  if (!globalForDb.__keyzorPglite) {
    const dataDir = path.join(process.cwd(), ".keyzor-data", "pgdata");
    try {
      fs.mkdirSync(path.dirname(dataDir), { recursive: true });
      globalForDb.__keyzorPglite = new PGlite(dataDir);
    } catch {
      globalForDb.__keyzorPglite = new PGlite();
    }
  }

  globalForDb.__keyzorDb = drizzlePglite(globalForDb.__keyzorPglite, { schema });
  return globalForDb.__keyzorDb;
}

// Lazy proxy so importing `db` during Next.js static build analysis never opens PGlite prematurely
export const db: DrizzleInstance = new Proxy({} as DrizzleInstance, {
  get(_target, prop, receiver) {
    const instance = getOrCreateDbInstance();
    const value = Reflect.get(instance, prop, receiver);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});

export async function ensureDatabaseReady(): Promise<void> {
  if (globalForDb.__keyzorInitPromise) {
    return globalForDb.__keyzorInitPromise;
  }

  globalForDb.__keyzorInitPromise = (async () => {
    let activeDb = getOrCreateDbInstance();
    try {
      await activeDb.execute(sql`SELECT 1`);
    } catch {
      // Recover if local .keyzor-data had a stale lock from an interrupted build worker
      globalForDb.__keyzorPglite = new PGlite();
      globalForDb.__keyzorDb = drizzlePglite(globalForDb.__keyzorPglite, {
        schema,
      });
      activeDb = globalForDb.__keyzorDb;
    }
    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        username TEXT,
        image TEXT,
        provider TEXT NOT NULL DEFAULT 'credentials',
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);

    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        key_hash TEXT NOT NULL UNIQUE,
        key_prefix TEXT NOT NULL,
        last_used_at TIMESTAMP,
        expires_at TIMESTAMP,
        last_skill_version INTEGER,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    await activeDb.execute(sql`
      ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP;
    `);
    await activeDb.execute(sql`
      ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS last_skill_version INTEGER;
    `);

    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        slug TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        share_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        share_version TEXT NOT NULL,
        default_stages JSONB NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);

    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS features (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        slug TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        current_stage_id TEXT,
        current_owner TEXT NOT NULL DEFAULT 'Unassigned',
        target_date TEXT,
        expected_date TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        priority TEXT NOT NULL DEFAULT 'high',
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);

    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS feature_stages (
        id TEXT PRIMARY KEY,
        feature_id TEXT NOT NULL REFERENCES features(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        owner TEXT NOT NULL DEFAULT '',
        planned_start_date TEXT,
        planned_end_date TEXT,
        actual_start_date TEXT,
        actual_end_date TEXT,
        agent_instructions TEXT NOT NULL DEFAULT '',
        proactive_trigger TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);

    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS feature_documents (
        id TEXT PRIMARY KEY,
        feature_id TEXT NOT NULL REFERENCES features(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL DEFAULT 'Architect',
        updated_by TEXT NOT NULL DEFAULT 'Architect',
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);

    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS stage_links (
        id TEXT PRIMARY KEY,
        feature_id TEXT NOT NULL REFERENCES features(id) ON DELETE CASCADE,
        stage_id TEXT REFERENCES feature_stages(id) ON DELETE SET NULL,
        document_id TEXT REFERENCES feature_documents(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        url TEXT NOT NULL,
        link_type TEXT NOT NULL DEFAULT 'other',
        created_by TEXT NOT NULL DEFAULT 'Architect',
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);

    await activeDb.execute(sql`
      ALTER TABLE stage_links ADD COLUMN IF NOT EXISTS document_id TEXT REFERENCES feature_documents(id) ON DELETE CASCADE;
    `);

    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS activity_logs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        feature_id TEXT REFERENCES features(id) ON DELETE CASCADE,
        actor_type TEXT NOT NULL DEFAULT 'agent',
        actor_name TEXT NOT NULL,
        action TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);

    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS project_collaborators (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL DEFAULT 'editor',
        invited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        joined_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);

    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS project_invites (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        code TEXT NOT NULL UNIQUE,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        uses_count INTEGER NOT NULL DEFAULT 0,
        expires_at TIMESTAMP,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    await activeDb.execute(sql`
      ALTER TABLE project_invites ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP;
    `);

    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS project_access_requests (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'pending',
        reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        reviewed_at TIMESTAMP
      )
    `);

    // ─── Agent auth v2 tables (docs/plans/KEYZOR_AGENT_AUTH_V2_SPEC.md §7) ───
    await activeDb.execute(sql`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_nudge_seen_at TIMESTAMP;
    `);
    await activeDb.execute(sql`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS pending_connect_project_id TEXT;
    `);
    await activeDb.execute(sql`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS pending_connect_expires_at TIMESTAMP;
    `);

    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS oauth_clients (
        id TEXT PRIMARY KEY,
        client_name TEXT NOT NULL,
        redirect_uris JSONB NOT NULL,
        registration_type TEXT NOT NULL,
        verified BOOLEAN NOT NULL DEFAULT FALSE,
        metadata_fetched_at TIMESTAMP,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);

    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS agent_grants (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        scopes JSONB NOT NULL,
        all_projects BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        last_used_at TIMESTAMP,
        last_used_location TEXT,
        expires_at TIMESTAMP NOT NULL,
        revoked_at TIMESTAMP
      )
    `);

    // Agent attribution on the audit trail (spec §5.3)
    await activeDb.execute(sql`
      ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
    `);
    await activeDb.execute(sql`
      ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS grant_id TEXT REFERENCES agent_grants(id) ON DELETE SET NULL;
    `);

    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS agent_grant_projects (
        grant_id TEXT NOT NULL REFERENCES agent_grants(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE
      )
    `);
    await activeDb.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS agent_grant_projects_pk ON agent_grant_projects (grant_id, project_id);
    `);

    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS agent_tokens (
        id TEXT PRIMARY KEY,
        grant_id TEXT NOT NULL REFERENCES agent_grants(id) ON DELETE CASCADE,
        family_id TEXT NOT NULL,
        token_type TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        audience TEXT NOT NULL,
        expires_at TIMESTAMP NOT NULL,
        used_at TIMESTAMP,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);

    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS oauth_pending_authorizations (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        code_hash TEXT NOT NULL UNIQUE,
        user_code TEXT,
        client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        grant_id TEXT REFERENCES agent_grants(id) ON DELETE CASCADE,
        redirect_uri TEXT,
        code_challenge TEXT,
        resource TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        expires_at TIMESTAMP NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);

    // Device flow (spec §4.2, Phase 3)
    await activeDb.execute(sql`
      ALTER TABLE oauth_pending_authorizations ADD COLUMN IF NOT EXISTS device_name TEXT;
    `);
    await activeDb.execute(sql`
      ALTER TABLE oauth_pending_authorizations ADD COLUMN IF NOT EXISTS request_location TEXT;
    `);
    await activeDb.execute(sql`
      ALTER TABLE oauth_pending_authorizations ADD COLUMN IF NOT EXISTS poll_interval INTEGER;
    `);
    await activeDb.execute(sql`
      ALTER TABLE oauth_pending_authorizations ADD COLUMN IF NOT EXISTS last_polled_at TIMESTAMP;
    `);
    await activeDb.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS oauth_pending_user_code_idx
        ON oauth_pending_authorizations (user_code) WHERE user_code IS NOT NULL;
    `);

    // Fixed-window rate limits for OAuth endpoints (serverless-safe, spec §10)
    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS oauth_rate_limits (
        key TEXT PRIMARY KEY,
        window_start TIMESTAMP NOT NULL,
        count INTEGER NOT NULL
      )
    `);

    // ─── KPPs, personal projects (docs/plans/KEYZOR_KPP_SPEC.md §3) ───
    await activeDb.execute(sql`
      ALTER TABLE projects ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'software';
    `);
    await activeDb.execute(sql`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS timezone TEXT;
    `);
    await activeDb.execute(sql`
      CREATE TABLE IF NOT EXISTS items (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        kind TEXT NOT NULL DEFAULT 'todo',
        parent_id TEXT REFERENCES items(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open',
        priority TEXT NOT NULL DEFAULT 'normal',
        area TEXT,
        estimate_minutes INTEGER,
        surface_on TEXT,
        due_on TEXT,
        repeat JSONB,
        links JSONB NOT NULL DEFAULT '[]'::jsonb,
        last_completed_at TIMESTAMP,
        completed_by TEXT,
        created_by TEXT NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    await activeDb.execute(sql`
      CREATE INDEX IF NOT EXISTS items_project_status_idx ON items (project_id, status);
    `);
    await activeDb.execute(sql`
      ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS item_id TEXT REFERENCES items(id) ON DELETE CASCADE;
    `);

    // Migrations for username column & per-owner project slug uniqueness
    try {
      await activeDb.execute(sql`
        ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;
      `);
    } catch {}

    try {
      await activeDb.execute(sql`
        ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_slug_unique;
      `);
    } catch {}

    try {
      await activeDb.execute(sql`
        ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_slug_key;
      `);
    } catch {}

    try {
      await activeDb.execute(sql`
        CREATE UNIQUE INDEX IF NOT EXISTS projects_owner_slug_idx ON projects (owner_id, slug);
      `);
    } catch {}

    try {
      await activeDb.execute(sql`
        UPDATE users
        SET username = 'demo'
        WHERE id = 'usr_architect_peter';
      `);
    } catch {}

    try {
      // Disambiguate any existing duplicate non-null usernames before creating index
      const duplicateUsers = await activeDb.execute(sql`
        SELECT id, username, email, created_at,
               ROW_NUMBER() OVER (PARTITION BY LOWER(username) ORDER BY created_at ASC) as rn
        FROM users
        WHERE username IS NOT NULL AND id != 'usr_architect_peter'
      `);
      const rows = (duplicateUsers as any).rows || duplicateUsers || [];
      for (const row of rows) {
        if (row.rn > 1) {
          const suffix = Math.floor(1000 + Math.random() * 9000);
          await activeDb.execute(sql`
            UPDATE users SET username = ${row.username + "-" + suffix} WHERE id = ${row.id}
          `);
        }
      }
    } catch {}

    try {
      await activeDb.execute(sql`
        CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique_idx
        ON users (LOWER(username))
        WHERE username IS NOT NULL AND id != 'usr_architect_peter';
      `);
    } catch {}

    const existingUsers = await activeDb
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, DEFAULT_USER_ID));

    if (existingUsers.length === 0) {
      await seedInitialWorkspace(activeDb);
    }

    // Auto-prune legacy demo seed data and test users from existing databases
    await activeDb
      .delete(schema.projects)
      .where(eq(schema.projects.slug, "enterprise-cloud-v2"));
    await activeDb
      .delete(schema.apiKeys)
      .where(
        sql`key_prefix LIKE 'kz_live_demo%' OR key_prefix LIKE 'kz_live_eXKA%' OR id = 'key_default_agent'`
      );
    await activeDb
      .delete(schema.users)
      .where(sql`email LIKE '%@example.com'`);
  })();

  return globalForDb.__keyzorInitPromise;
}

export function isPlaceholderEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  return (
    normalized.endsWith("@kazor.app") ||
    normalized.endsWith("@keyzor.vercel.app") ||
    normalized.endsWith("@example.com")
  );
}

export async function reconcileLegacyDefaultUserAssets(
  activeDb: DrizzleInstance,
  targetUserId: string
): Promise<void> {
  if (!targetUserId || targetUserId === DEFAULT_USER_ID) return;

  // Find any legacy default placeholder rows
  const legacyUsers = await activeDb
    .select()
    .from(schema.users)
    .where(
      sql`id = ${DEFAULT_USER_ID} OR LOWER(email) IN ('architect@kazor.app', 'architect@keyzor.vercel.app')`
    );

  const sourceUserIds = Array.from(
    new Set([
      DEFAULT_USER_ID,
      ...legacyUsers.map((u) => u.id).filter((id) => id !== targetUserId),
    ])
  );

  for (const sourceId of sourceUserIds) {
    if (sourceId === targetUserId) continue;

    await activeDb
      .update(schema.projects)
      .set({ ownerId: targetUserId })
      .where(eq(schema.projects.ownerId, sourceId));

    await activeDb
      .update(schema.apiKeys)
      .set({ userId: targetUserId })
      .where(eq(schema.apiKeys.userId, sourceId));

    await activeDb
      .update(schema.projectInvites)
      .set({ createdBy: targetUserId })
      .where(eq(schema.projectInvites.createdBy, sourceId));

    await activeDb
      .update(schema.projectCollaborators)
      .set({ invitedBy: targetUserId })
      .where(eq(schema.projectCollaborators.invitedBy, sourceId));

    await activeDb
      .update(schema.projectAccessRequests)
      .set({ reviewedBy: targetUserId })
      .where(eq(schema.projectAccessRequests.reviewedBy, sourceId));

    if (sourceId !== DEFAULT_USER_ID) {
      await activeDb
        .delete(schema.users)
        .where(eq(schema.users.id, sourceId));
    }
  }

  await activeDb.execute(sql`
    DELETE FROM project_collaborators
    WHERE user_id = ${targetUserId}
      AND project_id IN (SELECT id FROM projects WHERE owner_id = ${targetUserId})
  `);
}

async function seedInitialWorkspace(activeDb: DrizzleInstance) {
  await activeDb.insert(schema.users).values({
    id: DEFAULT_USER_ID,
    email: "architect@keyzor.vercel.app",
    name: "Lead Architect (CPO / Dev)",
    provider: "credentials",
  });
}
