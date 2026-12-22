import { randomUUID } from 'node:crypto';
import express from 'express';
import { HttpError } from './errors.js';
import { MAX_FILE_SIZE } from './files.js';
import { listInput, noteInput, starsInput, uploadInput, uuid } from './validate.js';

const PAGE_SIZE = 24;
const UPLOADS_PER_DAY = 30;

const SORTS = {
  newest: 'n.created_at desc, n.id',
  downloads: 'n.downloads desc, n.created_at desc, n.id',
  rating: 'coalesce(r.stars, 0) desc, r.count desc nulls last, n.created_at desc, n.id',
};

const NOTE_SELECT = `
  select n.id, n.title, n.subject, n.topic, n.university, n.semester, n.description, n.tags,
         n.mime, n.file_name as "fileName", n.downloads, n.created_at as "createdAt",
         n.author_id as "authorId", u.name as author,
         coalesce(r.stars, 0)::float8 as stars, coalesce(r.count, 0)::int as "ratingCount"
  from notes n
  join users u on u.id = n.author_id
  left join (select note_id, avg(stars) as stars, count(*) as count from ratings group by note_id) r
    on r.note_id = n.id`;

export function createApp({ db, files, verifyToken }) {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', express.json({ limit: '50kb' }));

  async function requireUser(req, res, next) {
    const token = /^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1];
    if (!token) throw new HttpError(401, 'Please log in first.');
    const user = await verifyToken(token);
    // A token without a name must not overwrite a name saved earlier.
    await db.query(
      `insert into users (id, name) values ($1, coalesce(nullif($2, ''), 'Student'))
       on conflict (id) do update set name = excluded.name where $2 <> '' and users.name <> excluded.name`,
      [user.id, user.name],
    );
    req.user = user;
    next();
  }

  app.get('/api/health', async (req, res) => {
    await db.query('select 1 from notes limit 1');
    res.json({ ok: true });
  });

  app.get('/api/notes', async (req, res) => {
    const { q, subject, sort, page } = listInput(req.query);
    const where = `where ($1 = '' or n.subject = $1) and ($2 = '' or
      concat_ws(' ', n.title, n.topic, n.subject, n.university, array_to_string(n.tags, ' ')) ilike $3)`;
    const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const order = Object.hasOwn(SORTS, sort) ? SORTS[sort] : SORTS.newest;
    const [list, count] = await Promise.all([
      db.query(`${NOTE_SELECT} ${where} order by ${order} limit $4 offset $5`,
        [subject, q, pattern, PAGE_SIZE, (page - 1) * PAGE_SIZE]),
      db.query(`select count(*)::int as total from notes n ${where}`, [subject, q, pattern]),
    ]);
    const { total } = count.rows[0];
    res.json({ notes: list.rows, total, page, hasMore: page * PAGE_SIZE < total });
  });

  app.get('/api/stats', async (req, res) => {
    const { rows } = await db.query(`select count(*)::int as notes, count(distinct subject)::int as subjects,
      coalesce(sum(downloads), 0)::int as downloads from notes`);
    res.json(rows[0]);
  });

  app.get('/api/leaderboard', async (req, res) => {
    const [uploaders, notes] = await Promise.all([
      db.query(`select u.name, count(*)::int as uploads from notes n join users u on u.id = n.author_id
        group by u.id order by uploads desc, min(n.created_at) limit 4`),
      db.query('select title, subject, downloads from notes order by downloads desc, created_at limit 4'),
    ]);
    res.json({ uploaders: uploaders.rows, notes: notes.rows });
  });

  // Uploading takes two steps: ask for an upload link here, then publish the note below.
  app.post('/api/uploads', requireUser, async (req, res) => {
    const file = uploadInput(req.body);
    const stale = await db.query(
      `delete from uploads where user_id = $1 and created_at < now() - interval '1 day' returning path`, [req.user.id]);
    await removeFiles(stale.rows.map(r => r.path));

    const used = await db.query(`select
      (select count(*) from uploads where user_id = $1)::int +
      (select count(*) from notes where author_id = $1 and created_at > now() - interval '1 day')::int as count`, [req.user.id]);
    if (used.rows[0].count >= UPLOADS_PER_DAY) throw new HttpError(429, 'You have reached today\'s upload limit. Try again tomorrow.');

    const path = `${randomUUID()}.${file.ext}`;
    const url = await files.uploadUrl(path);
    const { rows } = await db.query(
      'insert into uploads (user_id, path, file_name, mime, size) values ($1, $2, $3, $4, $5) returning id',
      [req.user.id, path, file.fileName, file.mime, file.size]);
    res.status(201).json({ uploadId: rows[0].id, url, mime: file.mime });
  });

  app.post('/api/notes', requireUser, async (req, res) => {
    const note = noteInput(req.body);
    const upload = (await db.query('select path from uploads where id = $1 and user_id = $2', [note.uploadId, req.user.id])).rows[0];
    if (!upload) throw new HttpError(404, 'Upload not found. Please choose the file again.');
    const size = await files.size(upload.path);
    if (size === null) throw new HttpError(409, 'The file has not finished uploading.');
    if (size < 1 || size > MAX_FILE_SIZE) throw new HttpError(400, 'The file can be at most 20 MB.');

    // One statement, so a double click cannot publish the same upload twice.
    const { rows } = await db.query(
      `with file as (delete from uploads where id = $1 and user_id = $2 returning *)
       insert into notes (author_id, title, subject, topic, university, semester, description, tags, file_path, file_name, mime, size)
       select user_id, $3, $4, $5, $6, $7, $8, $9::text[], path, file_name, mime, $10::int from file
       returning id`,
      [note.uploadId, req.user.id, note.title, note.subject, note.topic, note.university,
        note.semester, note.description, note.tags, size]);
    if (!rows.length) throw new HttpError(409, 'This file is already published.');
    res.status(201).json(await getNote(rows[0].id));
  });

  app.delete('/api/notes/:id', requireUser, async (req, res) => {
    const id = uuid(req.params.id);
    const { rows } = await db.query('delete from notes where id = $1 and author_id = $2 returning file_path', [id, req.user.id]);
    if (!rows.length) {
      await getNote(id);
      throw new HttpError(403, 'You can only delete your own notes.');
    }
    await removeFiles([rows[0].file_path]);
    res.status(204).end();
  });

  app.post('/api/notes/:id/download', async (req, res) => {
    const id = uuid(req.params.id);
    const found = (await db.query('select file_path from notes where id = $1', [id])).rows[0];
    if (!found) throw new HttpError(404, 'Note not found.');
    const url = await files.downloadUrl(found.file_path);
    await db.query('update notes set downloads = downloads + 1 where id = $1', [id]);
    res.json({ url });
  });

  app.put('/api/notes/:id/rating', requireUser, async (req, res) => {
    const id = uuid(req.params.id);
    const stars = starsInput(req.body);
    const note = await getNote(id);
    if (note.authorId === req.user.id) throw new HttpError(403, 'You cannot rate your own notes.');
    await db.query(
      `insert into ratings (note_id, user_id, stars) values ($1, $2, $3)
       on conflict (note_id, user_id) do update set stars = excluded.stars, updated_at = now()`,
      [id, req.user.id, stars]);
    res.json(await getNote(id));
  });

  if (files.local) {
    app.put('/api/local-files/:path', express.raw({ type: () => true, limit: MAX_FILE_SIZE }), async (req, res) => {
      const { rows } = await db.query('select 1 from uploads where path = $1', [req.params.path]);
      if (!rows.length) throw new HttpError(404, 'Upload not found.');
      await files.save(req.params.path, req.body);
      res.status(204).end();
    });
    app.get('/api/local-files/:path', async (req, res) => {
      const { rows } = await db.query('select mime from notes where file_path = $1', [req.params.path]);
      if (!rows.length) throw new HttpError(404, 'File not found.');
      res.type(rows[0].mime).send(await files.read(req.params.path));
    });
  }

  app.use('/api', () => { throw new HttpError(404, 'Not found.'); });

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That is too large.' });
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'The request could not be read.' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });

  async function getNote(id) {
    const { rows } = await db.query(`${NOTE_SELECT} where n.id = $1`, [id]);
    if (!rows.length) throw new HttpError(404, 'Note not found.');
    return rows[0];
  }

  // The database row is already gone, so a leftover file must not fail the request.
  async function removeFiles(paths) {
    try {
      await files.remove(paths);
    } catch (err) {
      console.error('Could not remove files:', paths, err);
    }
  }

  return app;
}
