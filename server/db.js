import { mkdir, readFile } from 'node:fs/promises';
import pg from 'pg';

const schemaFile = new URL('../db/schema.sql', import.meta.url);

export function connectPostgres(url) {
  const parsed = new URL(url);
  const local = ['localhost', '127.0.0.1'].includes(parsed.hostname);
  // Supabase signs its database certificate with its own authority, which Node does not
  // know. The connection is encrypted, the same as Postgres's sslmode=require.
  parsed.searchParams.delete('sslmode');
  const pool = new pg.Pool({
    connectionString: parsed.toString(),
    ssl: local ? false : { rejectUnauthorized: false },
    max: 3,
    connectionTimeoutMillis: 8000,
  });
  // Without a listener, a dropped idle connection would crash the process.
  pool.on('error', err => console.error('Idle database connection failed:', err.message));
  return {
    query: (sql, params) => pool.query(sql, params),
    exec: sql => pool.query(sql),
    close: () => pool.end(),
  };
}

// Postgres running inside Node, for local work and tests.
export async function connectLocal(dir) {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir) await mkdir(dir, { recursive: true });
  const db = await PGlite.create(dir);
  return {
    query: (sql, params) => db.query(sql, params),
    exec: sql => db.exec(sql),
    close: () => db.close(),
  };
}

export async function applySchema(db) {
  const schema = await readFile(schemaFile, 'utf8');
  // The lock stops two deploys from changing the tables at the same moment.
  await db.exec(`begin; select pg_advisory_xact_lock(724011); ${schema} commit;`);
}
