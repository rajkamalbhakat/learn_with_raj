// Runs the site and the API on your computer. Without a .env file it uses a local
// database and saves files in .data/.
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp } from '../server/app.js';
import { firebaseVerifier } from '../server/auth.js';
import { readConfig } from '../server/config.js';
import { applySchema, connectLocal, connectPostgres } from '../server/db.js';
import { localFiles, supabaseFiles } from '../server/files.js';

const at = p => fileURLToPath(new URL(`../${p}`, import.meta.url));
const config = readConfig();
const db = config.databaseUrl ? connectPostgres(config.databaseUrl) : await connectLocal(at('.data/db'));
const files = config.supabaseUrl && config.supabaseKey
  ? supabaseFiles(config.supabaseUrl, config.supabaseKey)
  : localFiles(at('.data/files'));
if (!config.databaseUrl) await applySchema(db);

const site = express();
site.use(express.static(at('public')));
site.use(createApp({ db, files, verifyToken: firebaseVerifier(config.firebaseProjectId) }));

const port = Number(process.env.PORT) || 3000;
// Firebase allows logins from localhost, so open this address and not an IP address.
site.listen(port, () => console.log(`Learn with Raj is running at http://localhost:${port}`));
