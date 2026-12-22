import { randomUUID } from 'node:crypto';
import express from 'express';
import { HttpError } from './errors.js';
import { MAX_FILE_SIZE } from './files.js';
import { askInput, commentInput, listInput, noteInput, reportInput, requestInput, SUBJECTS, starsInput, UNIVERSITIES, uploadInput, uuid } from './validate.js';

const PAGE_SIZE = 24;
const REQUESTS_PAGE = 10;
const UPLOADS_PER_DAY = 30;
const COMMENTS_PER_DAY = 50;
const REQUESTS_PER_DAY = 5;
const REPORTS_PER_DAY = 20;
// Questions, summaries and quizzes all count.
const QUESTIONS_PER_DAY = 20;
const QUESTIONS_PER_DAY_ADMIN = 100;
const QUESTIONS_PER_DAY_SITE = 300;

const SORTS = {
  newest: 'n.created_at desc, n.id',
  downloads: 'n.downloads desc, n.created_at desc, n.id',
  year: 'n.exam_year desc nulls last, n.created_at desc, n.id',
  rating: 'coalesce(r.stars, 0) desc, r.count desc nulls last, n.created_at desc, n.id',
};

// $1 is the visitor's user id, or null when they are not logged in.
const NOTE_SELECT = `
  select n.id, n.title, n.subject, n.topic, n.university, n.semester, n.description, n.tags,
         n.video_id as "videoId", n.mime, n.file_name as "fileName", n.downloads, n.created_at as "createdAt",
         n.author_id as "authorId", u.name as author,
         n.kind, n.exam_year as "examYear",
         (select count(*) from comments c where c.note_id = n.id)::int as "commentCount",
         coalesce(r.stars, 0)::float8 as stars, coalesce(r.count, 0)::int as "ratingCount",
         n.pinned_at is not null as pinned,
         exists (select 1 from saves s where s.note_id = n.id and s.user_id = $1) as saved
  from notes n
  join users u on u.id = n.author_id
  left join (select note_id, avg(stars) as stars, count(*) as count from ratings group by note_id) r
    on r.note_id = n.id`;

// Finds text anywhere in a column, with % and _ meaning themselves.
const likePattern = q => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

// The lists people choose from start with the usual names, then the ones students added.
const USUAL = { subject: SUBJECTS, university: UNIVERSITIES };

// "Delhi University (DU)" is also found as "Delhi University" and as "DU".
const usualName = (column, name) => USUAL[column].find(usual =>
  [usual, ...usual.split(/ \(|\)/)].filter(Boolean).some(part => part.toLowerCase() === name.toLowerCase()));

export function createApp({ db, files, verifyToken, ai, adminEmail = '' }) {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', express.json({ limit: '500kb' }));

  async function readUser(req) {
    const token = /^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1];
    return token ? verifyToken(token) : null;
  }

  // Checks the login and saves the person. Blocked people pass, so use requireUser for anything they may not do.
  async function signIn(req, res, next) {
    const user = await readUser(req);
    if (!user) throw new HttpError(401, 'Please log in first.');
    // A token without a name must not overwrite a name saved earlier.
    const { rows } = await db.query(
      `with saved as (
         insert into users (id, name) values ($1, coalesce(nullif($2, ''), 'Student'))
         on conflict (id) do update set name = excluded.name where $2 <> '' and users.name <> excluded.name)
       select blocked_at from users where id = $1`,
      [user.id, user.name],
    );
    const admin = adminEmail !== '' && user.email === adminEmail;
    req.user = { id: user.id, admin, blocked: !admin && Boolean(rows[0]?.blocked_at) };
    next();
  }

  function refuseBlocked(req, res, next) {
    if (req.user.blocked) throw new HttpError(403, 'Your account has been blocked by the site owner.');
    next();
  }

  function refuseOthers(req, res, next) {
    if (!req.user.admin) throw new HttpError(403, 'Only the site owner can do this.');
    next();
  }

  const requireUser = [signIn, refuseBlocked];
  const questionsPerDay = user => (user.admin ? QUESTIONS_PER_DAY_ADMIN : QUESTIONS_PER_DAY);

  // Every route under /api/admin is for the site owner only.
  app.use('/api/admin', signIn, refuseOthers);

  app.get('/api/health', async (req, res) => {
    await db.query('select 1 from notes limit 1');
    res.json({ ok: true });
  });

  app.get('/api/me', signIn, (req, res) => {
    const { admin, blocked } = req.user;
    res.json({ admin, blocked, questionsPerDay: questionsPerDay(req.user) });
  });

  app.get('/api/notes', async (req, res) => {
    const { q, subject, sort, view, author, kind, university, page } = listInput(req.query);
    const user = await readUser(req);
    if ((view === 'mine' || view === 'saved') && !user) throw new HttpError(401, 'Please log in first.');
    const only = {
      mine: 'and n.author_id = $1',
      saved: 'and exists (select 1 from saves s where s.note_id = n.id and s.user_id = $1)',
    };
    const where = `where ($2 = '' or lower(n.subject) = lower($2)) and ($3 = '' or
      concat_ws(' ', n.title, n.topic, n.subject, n.university, n.exam_year, array_to_string(n.tags, ' ')) ilike $4)
      and ($5 = '' or n.author_id = $5)
      and ($6 = 'all' or n.kind = $6) and ($7 = '' or lower(n.university) = lower($7))
      ${Object.hasOwn(only, view) ? only[view] : ''}`;
    // Saved notes and someone's own notes include papers, so nothing they kept is hidden.
    const filters = [user?.id ?? null, subject, q, likePattern(q), author, Object.hasOwn(only, view) ? 'all' : kind, university];
    // Pinned notes lead the normal list, but not a ranking or someone's own notes.
    const pinsFirst = Object.hasOwn(only, view) ? '' : 'n.pinned_at desc nulls last, ';
    const order = Object.hasOwn(SORTS, sort) && sort !== 'newest' ? SORTS[sort] : pinsFirst + SORTS.newest;
    const [list, count] = await Promise.all([
      db.query(`${NOTE_SELECT} ${where} order by ${order} limit $8 offset $9`, [...filters, PAGE_SIZE, (page - 1) * PAGE_SIZE]),
      db.query(`select count(*)::int as total, $1::text as visitor from notes n ${where}`, filters),
    ]);
    const { total } = count.rows[0];
    res.json({ notes: list.rows, total, page, hasMore: page * PAGE_SIZE < total });
  });

  app.get('/api/notes/:id', async (req, res) => {
    const user = await readUser(req);
    res.json(await getNote(uuid(req.params.id), user?.id));
  });

  app.get('/api/subjects', async (req, res) => { res.json(await namesOf('subject')); });
  app.get('/api/universities', async (req, res) => { res.json(await namesOf('university')); });

  app.get('/api/stats', async (req, res) => {
    const { rows } = await db.query(`select count(*)::int as notes, count(distinct lower(subject))::int as subjects,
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
    const url = await files.uploadUrl(path, file.mime);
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

    const subject = await knownName('subject', note.subject);
    const university = await knownName('university', note.university);

    // One statement, so a double click cannot publish the same upload twice.
    const { rows } = await db.query(
      `with file as (delete from uploads where id = $1 and user_id = $2 returning *)
       insert into notes (author_id, title, subject, topic, university, semester, description, tags, video_id, kind, exam_year, file_path, file_name, mime, size)
       select user_id, $3, $4, $5, $6, $7, $8, $9::text[], $11, $12, $13::smallint, path, file_name, mime, $10::int from file
       returning id`,
      [note.uploadId, req.user.id, note.title, subject, note.topic, university,
        note.semester, note.description, note.tags, size, note.videoId, note.kind, note.examYear]);
    if (!rows.length) throw new HttpError(409, 'This file is already published.');
    if (note.requestId) {
      await db.query('update requests set note_id = $1 where id = $2 and note_id is null', [rows[0].id, note.requestId]);
    }
    res.status(201).json(await getNote(rows[0].id, req.user.id));
  });

  app.delete('/api/notes/:id', requireUser, async (req, res) => {
    const id = uuid(req.params.id);
    const { rows } = await db.query(
      'delete from notes where id = $1 and (author_id = $2 or $3::boolean) returning file_path', [id, req.user.id, req.user.admin]);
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
    res.json(await getNote(id, req.user.id));
  });

  app.put('/api/notes/:id/save', requireUser, async (req, res) => {
    const id = uuid(req.params.id);
    await getNote(id);
    await db.query('insert into saves (user_id, note_id) values ($1, $2) on conflict do nothing', [req.user.id, id]);
    res.status(204).end();
  });

  app.delete('/api/notes/:id/save', requireUser, async (req, res) => {
    await db.query('delete from saves where user_id = $1 and note_id = $2', [req.user.id, uuid(req.params.id)]);
    res.status(204).end();
  });

  app.get('/api/notes/:id/comments', async (req, res) => {
    const id = uuid(req.params.id);
    const { page } = listInput(req.query);
    const user = await readUser(req);
    const { rows } = await db.query(
      `select c.id, c.body as text, c.created_at as "createdAt", u.name as author,
         c.user_id = n.author_id as "byUploader", coalesce(c.user_id = $1, false) as mine
       from comments c join users u on u.id = c.user_id join notes n on n.id = c.note_id
       where c.note_id = $2 order by c.created_at desc, c.id limit $3 offset $4`,
      [user?.id ?? null, id, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]);
    res.json({ comments: rows.slice(0, PAGE_SIZE), hasMore: rows.length > PAGE_SIZE });
  });

  app.post('/api/notes/:id/comments', requireUser, async (req, res) => {
    const id = uuid(req.params.id);
    const comment = commentInput(req.body);
    await getNote(id);
    await checkDailyLimit('comments', req.user.id, COMMENTS_PER_DAY, 'You have written enough comments for today. Try again tomorrow.');
    await db.query('insert into comments (note_id, user_id, body) values ($1, $2, $3)', [id, req.user.id, comment]);
    res.status(204).end();
  });

  app.delete('/api/comments/:id', requireUser, async (req, res) => {
    await deleteOwn('comments', uuid(req.params.id, 'Comment not found.'), req.user, 'Comment not found.');
    res.status(204).end();
  });

  // Reporting again replaces the first report.
  app.put('/api/notes/:id/report', requireUser, async (req, res) => {
    const id = uuid(req.params.id);
    const { reason, details } = reportInput(req.body);
    const note = await getNote(id);
    if (note.authorId === req.user.id) throw new HttpError(403, 'This is your own note. You can delete it instead.');
    await checkDailyLimit('reports', req.user.id, REPORTS_PER_DAY, 'You have sent enough reports for today. Try again tomorrow.');
    await db.query(
      `insert into reports (note_id, user_id, reason, details) values ($1, $2, $3, $4)
       on conflict (note_id, user_id) do update set reason = excluded.reason, details = excluded.details, created_at = now()`,
      [id, req.user.id, reason, details]);
    res.status(204).end();
  });

  // Open requests come first.
  app.get('/api/requests', async (req, res) => {
    const { page } = listInput(req.query);
    const user = await readUser(req);
    const { rows } = await db.query(
      `select r.id, r.title, r.subject, r.university, r.details, r.note_id as "noteId", r.created_at as "createdAt",
         u.name as author, coalesce(r.user_id = $1, false) as mine
       from requests r join users u on u.id = r.user_id
       order by r.note_id is not null, r.created_at desc, r.id limit $2 offset $3`,
      [user?.id ?? null, REQUESTS_PAGE + 1, (page - 1) * REQUESTS_PAGE]);
    res.json({ requests: rows.slice(0, REQUESTS_PAGE), hasMore: rows.length > REQUESTS_PAGE });
  });

  app.post('/api/requests', requireUser, async (req, res) => {
    const { title, details, ...typed } = requestInput(req.body);
    await checkDailyLimit('requests', req.user.id, REQUESTS_PER_DAY, `You can ask for ${REQUESTS_PER_DAY} notes a day. Try again tomorrow.`);
    const subject = await knownName('subject', typed.subject);
    const university = await knownName('university', typed.university);
    await db.query('insert into requests (user_id, title, subject, university, details) values ($1, $2, $3, $4, $5)',
      [req.user.id, title, subject, university, details]);
    res.status(204).end();
  });

  app.delete('/api/requests/:id', requireUser, async (req, res) => {
    await deleteOwn('requests', uuid(req.params.id, 'Request not found.'), req.user, 'Request not found.');
    res.status(204).end();
  });

  app.post('/api/ask', requireUser, async (req, res) => {
    const { question, history, noteId } = askInput(req.body);
    const note = noteId ? await noteForAi(noteId) : null;
    const { result, left } = await useAi(req.user, async () =>
      ai.answer({ question, history, note: note?.details, file: note && await note.loadFile() }));
    res.json({ answer: result, left });
  });

  // Made once per note, then shown to everyone from the database without using up a question.
  app.post('/api/notes/:id/summary', requireUser, async (req, res) => {
    res.json(await madeOnce('summary', uuid(req.params.id), req.user));
  });

  // { fresh: true } replaces the quiz with new questions.
  app.post('/api/notes/:id/quiz', requireUser, async (req, res) => {
    res.json(await madeOnce('quiz', uuid(req.params.id), req.user, req.body?.fresh === true));
  });

  app.get('/api/admin/stats', async (req, res) => {
    const { rows } = await db.query(`select
      (select count(*) from users)::int as users,
      (select count(*) from users where blocked_at is not null)::int as blocked,
      (select count(*) from notes)::int as notes,
      (select count(distinct note_id) from reports)::int as reported,
      (select coalesce(sum(downloads), 0) from notes)::int as downloads,
      (select coalesce(sum(count), 0) from ai_usage)::int as questions,
      (select coalesce(sum(count), 0) from ai_usage where day = current_date)::int as "questionsToday"`);
    res.json(rows[0]);
  });

  app.get('/api/admin/users', async (req, res) => {
    const { q, page } = listInput(req.query);
    const { rows } = await db.query(
      `select u.id, u.name, u.created_at as "createdAt", u.blocked_at is not null as blocked, u.id = $1 as you,
         (select count(*) from notes n where n.author_id = u.id)::int as notes,
         (select coalesce(sum(a.count), 0) from ai_usage a where a.user_id = u.id)::int as questions
       from users u where u.name ilike $2
       order by u.created_at desc, u.id limit $3 offset $4`,
      [req.user.id, likePattern(q), PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]);
    res.json({ users: rows.slice(0, PAGE_SIZE), hasMore: rows.length > PAGE_SIZE });
  });

  const setBlocked = blocked => async (req, res) => {
    if (blocked && req.params.id === req.user.id) throw new HttpError(400, 'You cannot block yourself.');
    const { rows } = await db.query(
      'update users set blocked_at = case when $2::boolean then now() end where id = $1 returning id', [req.params.id, blocked]);
    if (!rows.length) throw new HttpError(404, 'User not found.');
    res.status(204).end();
  };
  app.put('/api/admin/users/:id/block', setBlocked(true));
  app.delete('/api/admin/users/:id/block', setBlocked(false));

  const setPinned = pinned => async (req, res) => {
    const { rows } = await db.query(
      'update notes set pinned_at = case when $2::boolean then now() end where id = $1 returning id', [uuid(req.params.id), pinned]);
    if (!rows.length) throw new HttpError(404, 'Note not found.');
    res.status(204).end();
  };
  app.put('/api/admin/notes/:id/pin', setPinned(true));
  app.delete('/api/admin/notes/:id/pin', setPinned(false));

  // One entry per reported note, the most reported first.
  app.get('/api/admin/reports', async (req, res) => {
    const { rows } = await db.query(
      `select n.id, n.title, n.subject, u.name as author, count(*)::int as count,
         json_agg(json_build_object('reason', r.reason, 'details', r.details, 'by', reporter.name) order by r.created_at desc) as reports
       from reports r
       join notes n on n.id = r.note_id
       join users u on u.id = n.author_id
       join users reporter on reporter.id = r.user_id
       group by n.id, u.name
       order by count(*) desc, max(r.created_at) desc, n.id limit 100`);
    res.json(rows);
  });

  app.delete('/api/admin/notes/:id/reports', async (req, res) => {
    await db.query('delete from reports where note_id = $1', [uuid(req.params.id)]);
    res.status(204).end();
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

  async function getNote(id, userId = null) {
    const { rows } = await db.query(`${NOTE_SELECT} where n.id = $2`, [userId, id]);
    if (!rows.length) throw new HttpError(404, 'Note not found.');
    return rows[0];
  }

  // `column` is 'subject' or 'university' here and below. A name goes away with the last note and request that use it.
  async function namesOf(column) {
    const { rows } = await db.query(
      `select distinct on (lower(name)) name from (
         select ${column} as name, created_at, id from notes
         union all select ${column}, created_at, id from requests) used
       where name <> '' order by lower(name), created_at, id`);
    return [...USUAL[column], ...rows.map(r => r.name).filter(name => !usualName(column, name))];
  }

  // "maths" joins "Maths", and "vtu" joins "VTU", instead of becoming a second choice in the list.
  async function knownName(column, name) {
    if (!name) return '';
    const usual = usualName(column, name);
    if (usual) return usual;
    const { rows } = await db.query(
      `select name from (
         select ${column} as name, created_at, id from notes
         union all select ${column}, created_at, id from requests) used
       where lower(name) = lower($1) order by created_at, id limit 1`, [name]);
    return rows[0]?.name ?? name;
  }

  // `table` is always one of our own table names, never something a visitor sent.
  async function checkDailyLimit(table, userId, limit, message) {
    const { rows } = await db.query(
      `select count(*)::int as count from ${table} where user_id = $1 and created_at > now() - interval '1 day'`, [userId]);
    if (rows[0].count >= limit) throw new HttpError(429, message);
  }

  async function deleteOwn(table, id, user, missing) {
    const { rows } = await db.query(
      `with found as (select user_id from ${table} where id = $1),
         gone as (delete from ${table} where id = $1 and (user_id = $2 or $3::boolean))
       select user_id = $2 or $3::boolean as allowed from found`, [id, user.id, user.admin]);
    if (!rows.length) throw new HttpError(404, missing);
    if (!rows[0].allowed) throw new HttpError(403, 'You can only delete your own.');
  }

  async function noteForAi(id) {
    const { title, subject, topic, description, tags, mime, kind, examYear } = await getNote(id);
    const details = { title, subject, topic, description, tags, ...(kind === 'paper' && { previousYearPaper: examYear }) };
    const loadFile = async () => {
      const { rows } = await db.query('select file_path from notes where id = $1', [id]);
      if (!rows.length) throw new HttpError(404, 'Note not found.');
      return { mime, data: await files.read(rows[0].file_path) };
    };
    return { details, loadFile };
  }

  // Runs one AI task and counts it. A task that fails is given back.
  async function useAi(user, task) {
    if (!ai) throw new HttpError(503, 'The AI helper is not set up yet.');
    const site = await db.query('select coalesce(sum(count), 0)::int as count from ai_usage where day = current_date');
    if (site.rows[0].count >= QUESTIONS_PER_DAY_SITE) throw new HttpError(429, 'The AI helper is resting for today. Try again tomorrow.');
    const limit = questionsPerDay(user);
    // Counted before asking, so questions sent at the same moment cannot pass the limit.
    const used = await db.query(
      `insert into ai_usage (user_id, count) values ($1, 1)
       on conflict (day, user_id) do update set count = ai_usage.count + 1 where ai_usage.count < $2
       returning count`, [user.id, limit]);
    if (!used.rows.length) throw new HttpError(429, `You can use the AI helper ${limit} times a day. Try again tomorrow.`);

    try {
      return { result: await task(), left: limit - used.rows[0].count };
    } catch (err) {
      await db.query('update ai_usage set count = count - 1 where day = current_date and user_id = $1 and count > 0', [user.id]);
      if (err instanceof HttpError) throw err;
      console.error('AI helper failed:', err);
      throw new HttpError(502, 'The AI helper could not answer right now. Please try again in a minute.');
    }
  }

  async function madeOnce(kind, id, user, fresh = false) {
    const note = await noteForAi(id);
    if (!fresh) {
      const { rows } = await db.query('select content from note_ai where note_id = $1 and kind = $2', [id, kind]);
      if (rows.length) return { [kind]: rows[0].content };
    }
    const { result, left } = await useAi(user, async () => {
      const made = await ai[kind]({ note: note.details, file: await note.loadFile() });
      if (!made.length) throw new HttpError(422, 'This note has too little to make a quiz from.');
      return made;
    });
    // The note may have been deleted while the AI was reading it.
    await db.query(
      `insert into note_ai (note_id, kind, content) select id, $2, $3::jsonb from notes where id = $1
       on conflict (note_id, kind) do update set content = excluded.content, created_at = now()`,
      [id, kind, JSON.stringify(result)]);
    return { [kind]: result, left };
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
