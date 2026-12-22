// Runs the site and the API on your computer, with a local database and files in .data/.
import { fileURLToPath } from 'node:url';
import express from 'express';
import { geminiHelper } from '../server/ai.js';
import { createApp } from '../server/app.js';
import { firebaseVerifier } from '../server/auth.js';
import { readConfig } from '../server/config.js';
import { applySchema, connectLocal } from '../server/db.js';
import { localFiles } from '../server/files.js';

const at = p => fileURLToPath(new URL(`../${p}`, import.meta.url));
const config = readConfig();
const db = await connectLocal(at('.data/db'));
await applySchema(db);

const site = express();
site.use(express.static(at('public')));
site.use(createApp({
  db,
  files: localFiles(at('.data/files')),
  verifyToken: firebaseVerifier(config.firebaseProjectId),
  adminEmail: config.adminEmail,
  askAi: config.geminiKey ? geminiHelper(config.geminiKey, config.geminiModels) : null,
}));

const port = Number(process.env.PORT) || 3000;
// Firebase allows logins from localhost, so open this address and not an IP address.
site.listen(port, () => console.log(`Learn with Raj is running at http://localhost:${port}`));
