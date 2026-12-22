// Creates the database tables. Vercel runs this on every deploy.
import { readConfig } from '../server/config.js';
import { applySchema, connectPostgres } from '../server/db.js';

const { setupDatabaseUrl } = readConfig();
if (!setupDatabaseUrl) {
  console.warn('Skipping database setup: DATABASE_URL is missing. See README.md.');
} else {
  const db = connectPostgres(setupDatabaseUrl);
  try {
    await applySchema(db);
    console.log('Database tables are ready.');
  } finally {
    await db.close();
  }
}
