import fs from 'fs';
import path from 'path';
import { PGlite } from '@electric-sql/pglite';
import { Pool } from 'pg';

export interface PgQueryResult<T extends Record<string, unknown> = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

type SqlExecutor = {
  mode: 'system-postgres' | 'embedded-postgres';
  query: <T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ) => Promise<PgQueryResult<T>>;
};

let executorPromise: Promise<SqlExecutor> | null = null;
let schemaInitialized = false;

function hasExternalPostgresConfig(): boolean {
  return Boolean(
    process.env.POSTGRES_URL?.trim() ||
      process.env.DATABASE_URL?.trim() ||
      process.env.PGHOST?.trim(),
  );
}

async function createExecutor(): Promise<SqlExecutor> {
  if (hasExternalPostgresConfig()) {
    const connectionString =
      process.env.POSTGRES_URL?.trim() || process.env.DATABASE_URL?.trim();
    const pool = new Pool(
      connectionString
        ? { connectionString }
        : {
            host: process.env.PGHOST,
            port: Number(process.env.PGPORT || 5432),
            database: process.env.PGDATABASE || 'documind',
            user: process.env.PGUSER || undefined,
            password: process.env.PGPASSWORD || undefined,
          },
    );
    await pool.query('SELECT 1');
    return {
      mode: 'system-postgres',
      query: async <T extends Record<string, unknown> = Record<string, unknown>>(
        sql: string,
        params: unknown[] = [],
      ) => {
        const res = await pool.query<T>(sql, params);
        return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
      },
    };
  }

  const dataDir = path.resolve(process.cwd(), 'data', 'pgdata');
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new PGlite(dataDir);
  await db.waitReady;

  return {
    mode: 'embedded-postgres',
    query: async <T extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params: unknown[] = [],
    ) => {
      const res = await db.query<T>(sql, params);
      return {
        rows: res.rows as T[],
        rowCount: res.affectedRows ?? res.rows.length,
      };
    },
  };
}

async function ensureSchema(exec: SqlExecutor): Promise<void> {
  if (schemaInitialized) return;

  await exec.query(`
    CREATE TABLE IF NOT EXISTS pg_users (
      uid TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await exec.query(`
    CREATE TABLE IF NOT EXISTS pg_documents_index (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      file_name TEXT NOT NULL,
      format TEXT NOT NULL,
      excerpt TEXT NOT NULL,
      media_type TEXT NOT NULL DEFAULT 'document',
      embedding_json TEXT NOT NULL DEFAULT '[]',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await exec.query(
    `CREATE INDEX IF NOT EXISTS idx_pg_docs_user ON pg_documents_index (user_id, created_at DESC);`,
  );

  await exec.query(`
    CREATE TABLE IF NOT EXISTS pg_research_jobs (
      interaction_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      query TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'in_progress',
      report_markdown TEXT NOT NULL DEFAULT '',
      thoughts_json TEXT NOT NULL DEFAULT '[]',
      citations_json TEXT NOT NULL DEFAULT '[]',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await exec.query(
    `CREATE INDEX IF NOT EXISTS idx_pg_research_user ON pg_research_jobs (user_id, updated_at DESC);`,
  );

  await exec.query(`
    CREATE TABLE IF NOT EXISTS pg_chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      model TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      interaction_id TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await exec.query(
    `CREATE INDEX IF NOT EXISTS idx_pg_chat_user_session ON pg_chat_messages (user_id, session_id, created_at ASC);`,
  );

  await exec.query(`
    CREATE TABLE IF NOT EXISTS pg_decisions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      input_excerpt TEXT NOT NULL,
      answers_json TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await exec.query(`
    CREATE TABLE IF NOT EXISTS pg_media_assets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      prompt TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  schemaInitialized = true;
}

export async function getPostgresExecutor(): Promise<SqlExecutor> {
  if (!executorPromise) {
    executorPromise = createExecutor().catch((err) => {
      executorPromise = null;
      throw err;
    });
  }
  const exec = await executorPromise;
  await ensureSchema(exec);
  return exec;
}

export async function upsertPgUser(uid: string, email: string, displayName = ''): Promise<void> {
  const exec = await getPostgresExecutor();
  await exec.query(
    `INSERT INTO pg_users (uid, email, display_name, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (uid) DO UPDATE SET
       email = EXCLUDED.email,
       display_name = COALESCE(NULLIF(EXCLUDED.display_name, ''), pg_users.display_name),
       updated_at = NOW()`,
    [uid, email, displayName],
  );
}

export async function upsertPgDocumentIndex(params: {
  id: string;
  userId: string;
  title: string;
  fileName: string;
  format: string;
  excerpt: string;
  mediaType?: string;
  embedding?: number[];
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const exec = await getPostgresExecutor();
  await exec.query(
    `INSERT INTO pg_documents_index
      (id, user_id, title, file_name, format, excerpt, media_type, embedding_json, metadata_json, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
     ON CONFLICT (id) DO UPDATE SET
       title = EXCLUDED.title,
       file_name = EXCLUDED.file_name,
       format = EXCLUDED.format,
       excerpt = EXCLUDED.excerpt,
       media_type = EXCLUDED.media_type,
       embedding_json = CASE WHEN EXCLUDED.embedding_json = '[]' THEN pg_documents_index.embedding_json ELSE EXCLUDED.embedding_json END,
       metadata_json = EXCLUDED.metadata_json`,
    [
      params.id,
      params.userId,
      params.title.slice(0, 220),
      params.fileName.slice(0, 220),
      params.format.slice(0, 32),
      params.excerpt.slice(0, 4000),
      params.mediaType || 'document',
      JSON.stringify(params.embedding || []),
      JSON.stringify(params.metadata || {}),
    ],
  );
}

export async function getPostgresOverviewForUser(userId: string) {
  const exec = await getPostgresExecutor();
  const [verRes, docsCountRes, researchCountRes, chatCountRes, decisionsCountRes, recentDocsRes] =
    await Promise.all([
      exec.query<{ version: string }>('SELECT version() AS version'),
      exec.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM pg_documents_index WHERE user_id = $1', [
        userId,
      ]),
      exec.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM pg_research_jobs WHERE user_id = $1', [
        userId,
      ]),
      exec.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM pg_chat_messages WHERE user_id = $1', [
        userId,
      ]),
      exec.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM pg_decisions WHERE user_id = $1', [
        userId,
      ]),
      exec.query<{
        id: string;
        title: string;
        file_name: string;
        format: string;
        media_type: string;
        excerpt: string;
        created_at: string;
      }>(
        `SELECT id, title, file_name, format, media_type, LEFT(excerpt, 240) AS excerpt, created_at::text
         FROM pg_documents_index
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 40`,
        [userId],
      ),
    ]);

  return {
    engineMode: exec.mode,
    version: verRes.rows[0]?.version || 'PostgreSQL',
    counts: {
      indexedDocuments: Number(docsCountRes.rows[0]?.c || 0),
      researchJobs: Number(researchCountRes.rows[0]?.c || 0),
      chatMessages: Number(chatCountRes.rows[0]?.c || 0),
      decisionsEvaluated: Number(decisionsCountRes.rows[0]?.c || 0),
    },
    recentDocuments: recentDocsRes.rows,
  };
}
