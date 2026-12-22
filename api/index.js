// Vercel runs this file for every /api request.
import { geminiHelper } from '../server/ai.js';
import { createApp } from '../server/app.js';
import { firebaseVerifier } from '../server/auth.js';
import { readConfig } from '../server/config.js';
import { connectPostgres } from '../server/db.js';
import { blobFiles } from '../server/files.js';

const config = readConfig();

export default config.databaseUrl && config.hasBlobStore
  ? createApp({
      db: connectPostgres(config.databaseUrl),
      files: blobFiles(),
      verifyToken: firebaseVerifier(config.firebaseProjectId),
      adminEmail: config.adminEmail,
      askAi: config.geminiKey ? geminiHelper(config.geminiKey, config.geminiModels) : null,
    })
  : (req, res) => {
      res.status(503).json({ error: 'The database is not connected yet. See the setup steps in README.md.' });
    };
