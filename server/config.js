// Vercel fills in the database and storage values when they are connected to the project.
export function readConfig(env = process.env) {
  return {
    databaseUrl: env.DATABASE_URL || '',
    setupDatabaseUrl: env.DATABASE_URL_UNPOOLED || env.DATABASE_URL || '',
    hasBlobStore: Boolean(env.BLOB_STORE_ID || env.BLOB_READ_WRITE_TOKEN),
    firebaseProjectId: env.FIREBASE_PROJECT_ID || 'learnwithraj-e1406',
    geminiKey: env.GEMINI_API_KEY || '',
    geminiModel: env.GEMINI_MODEL || 'gemini-flash-latest',
  };
}
