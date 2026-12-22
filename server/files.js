import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

export const BUCKET = 'note-files';
export const MAX_FILE_SIZE = 20 * 1024 * 1024;
export const FILE_TYPES = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  txt: 'text/plain',
};

// Files go straight from the browser to Supabase with a one-time link, because
// Vercel does not accept request bodies over 4.5 MB.
export function supabaseFiles(url, key) {
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const bucket = client.storage.from(BUCKET);
  const unwrap = ({ data, error }) => {
    if (error) throw error;
    return data;
  };
  return {
    async setup() {
      const options = {
        public: false,
        fileSizeLimit: MAX_FILE_SIZE,
        allowedMimeTypes: [...new Set(Object.values(FILE_TYPES))],
      };
      const buckets = unwrap(await client.storage.listBuckets());
      const exists = buckets.some(b => b.name === BUCKET);
      unwrap(await (exists ? client.storage.updateBucket(BUCKET, options) : client.storage.createBucket(BUCKET, options)));
    },
    async uploadUrl(filePath) {
      return unwrap(await bucket.createSignedUploadUrl(filePath)).signedUrl;
    },
    async size(filePath) {
      const { data, error } = await bucket.info(filePath);
      if (error) {
        if ([400, 404].includes(Number(error.status ?? error.statusCode))) return null;
        throw error;
      }
      return data.size ?? data.metadata?.size ?? null;
    },
    async downloadUrl(filePath) {
      return unwrap(await bucket.createSignedUrl(filePath, 300)).signedUrl;
    },
    async remove(paths) {
      if (paths.length) unwrap(await bucket.remove(paths));
    },
  };
}

// Local work only: files live on disk and pass through /api/local-files.
export function localFiles(dir) {
  const locate = filePath => {
    const full = path.resolve(dir, filePath);
    if (!full.startsWith(path.resolve(dir) + path.sep)) throw new Error('Path is outside the files folder');
    return full;
  };
  const url = filePath => `/api/local-files/${filePath}`;
  return {
    local: true,
    async setup() {},
    async uploadUrl(filePath) { return url(filePath); },
    async downloadUrl(filePath) { return url(filePath); },
    async size(filePath) {
      try {
        return (await stat(locate(filePath))).size;
      } catch (err) {
        if (err.code === 'ENOENT') return null;
        throw err;
      }
    },
    async remove(paths) {
      await Promise.all(paths.map(p => rm(locate(p), { force: true })));
    },
    async save(filePath, body) {
      await mkdir(path.dirname(locate(filePath)), { recursive: true });
      await writeFile(locate(filePath), body);
    },
    read: filePath => readFile(locate(filePath)),
  };
}
