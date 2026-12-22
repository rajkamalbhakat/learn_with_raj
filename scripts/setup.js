// Creates the tables and the file bucket. Vercel runs this on every deploy.
import { readConfig } from '../server/config.js';
import { applySchema, connectPostgres } from '../server/db.js';
import { supabaseFiles } from '../server/files.js';

const config = readConfig();
if (!config.setupDatabaseUrl || !config.supabaseUrl || !config.supabaseKey) {
  console.warn('Skipping database setup: DATABASE_URL, SUPABASE_URL or SUPABASE_SECRET_KEY is missing. See README.md.');
} else {
  const db = connectPostgres(config.setupDatabaseUrl);
  try {
    await applySchema(db);
    console.log('Database tables are ready.');
  } finally {
    await db.close();
  }
  await supabaseFiles(config.supabaseUrl, config.supabaseKey).setup();
  console.log('File storage is ready.');
}
