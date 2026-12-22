// Vercel runs this file for every /api request.
import { createApp } from '../server/app.js';
import { firebaseVerifier } from '../server/auth.js';
import { readConfig } from '../server/config.js';
import { connectPostgres } from '../server/db.js';
import { supabaseFiles } from '../server/files.js';

const config = readConfig();
const ready = config.databaseUrl && config.supabaseUrl && config.supabaseKey;

export default ready
  ? createApp({
      db: connectPostgres(config.databaseUrl),
      files: supabaseFiles(config.supabaseUrl, config.supabaseKey),
      verifyToken: firebaseVerifier(config.firebaseProjectId),
    })
  : (req, res) => {
      res.status(503).json({ error: 'The database is not connected yet. See the setup steps in README.md.' });
    };
