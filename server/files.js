import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { BlobNotFoundError, del, head, issueSignedToken, presignUrl } from '@vercel/blob';

export const MAX_FILE_SIZE = 20 * 1024 * 1024;
export const FILE_TYPES = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  txt: 'text/plain',
};

// Files go straight from the browser to Vercel Blob with a one-time link, because
// Vercel does not accept request bodies over 4.5 MB.
export function blobFiles() {
  async function signedUrl(operation, pathname, minutes, limits = {}) {
    const validUntil = Date.now() + minutes * 60_000;
    const token = await issueSignedToken({ pathname, operations: [operation], validUntil, ...limits });
    const { presignedUrl } = await presignUrl(token, { operation, pathname, access: 'private', validUntil, ...limits });
    return presignedUrl;
  }
  return {
    uploadUrl: (filePath, mime) => signedUrl('put', filePath, 15, {
      allowedContentTypes: [mime],
      maximumSizeInBytes: MAX_FILE_SIZE,
    }),
    downloadUrl: filePath => signedUrl('get', filePath, 5),
    async read(filePath) {
      const res = await fetch(await signedUrl('get', filePath, 5), { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`Could not read a stored file (status ${res.status})`);
      return Buffer.from(await res.arrayBuffer());
    },
    async size(filePath) {
      try {
        return (await head(filePath)).size;
      } catch (err) {
        if (err instanceof BlobNotFoundError) return null;
        throw err;
      }
    },
    async remove(paths) {
      if (paths.length) await del(paths);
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
