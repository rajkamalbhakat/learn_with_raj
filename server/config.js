// The second names are the ones the Supabase integration for Vercel fills in.
export function readConfig(env = process.env) {
  return {
    hosted: Boolean(env.VERCEL),
    databaseUrl: env.DATABASE_URL || env.POSTGRES_URL || '',
    setupDatabaseUrl: env.POSTGRES_URL_NON_POOLING || env.DATABASE_URL || env.POSTGRES_URL || '',
    supabaseUrl: env.SUPABASE_URL || '',
    supabaseKey: env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '',
    firebaseProjectId: env.FIREBASE_PROJECT_ID || 'learnwithraj-e1406',
  };
}
