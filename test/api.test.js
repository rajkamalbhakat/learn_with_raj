import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createApp } from '../server/app.js';
import { firebaseVerifier } from '../server/auth.js';
import { applySchema, connectLocal, connectPostgres } from '../server/db.js';
import { localFiles } from '../server/files.js';

const PROJECT = 'test-project';
let db, dir, server, base, keys, otherKeys;
let askAi = async () => 'An answer';
let summarise = async () => 'A summary';
let makeQuiz = async () => [];

before(async () => {
  keys = await generateKeyPair('RS256');
  otherKeys = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'test', alg: 'RS256' };
  dir = await mkdtemp(path.join(tmpdir(), 'lwr-'));
  // Set TEST_DATABASE_URL to run against a real, empty Postgres. Its tables are cleared.
  db = process.env.TEST_DATABASE_URL ? connectPostgres(process.env.TEST_DATABASE_URL) : await connectLocal();
  await applySchema(db);
  await applySchema(db); // deploys run it again and again
  const app = createApp({ db, files: localFiles(dir), verifyToken: firebaseVerifier(PROJECT, createLocalJWKSet({ keys: [jwk] })), ai: { answer: input => askAi(input), summary: input => summarise(input), quiz: input => makeQuiz(input) }, adminEmail: 'owner@example.com' });
  server = await new Promise(resolve => { const s = app.listen(0, () => resolve(s)); });
  base = `http://localhost:${server.address().port}`;
});
beforeEach(() => db.exec('truncate users cascade'));
after(async () => {
  server?.close();
  await db?.close();
  await rm(dir, { recursive: true, force: true });
});

function token(id, { name, email = `${id}@example.com`, verified = true, key = keys.privateKey, audience = PROJECT, expires = '1h' } = {}) {
  return new SignJWT({ name, email, email_verified: verified }).setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setSubject(id).setIssuer(`https://securetoken.google.com/${PROJECT}`).setAudience(audience)
    .setIssuedAt().setExpirationTime(expires).sign(key);
}

async function call(method, url, { as, body, auth } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (as || auth) headers.Authorization = `Bearer ${auth ?? await token(as, { name: as })}`;
  const res = await fetch(base + url, { method, headers, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function startUpload(as, content = 'hello', fileName = 'notes.txt') {
  const { body } = await call('POST', '/api/uploads', { as, body: { fileName, size: content.length } });
  const put = await fetch(base + body.url, { method: 'PUT', body: content });
  assert.equal(put.status, 204);
  return body.uploadId;
}

async function publish(as, fields = {}) {
  const uploadId = await startUpload(as);
  const res = await call('POST', '/api/notes', { as, body: { uploadId, title: 'Pointers', subject: 'DSA', topic: 'Basics', ...fields } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

test('a published note is listed, counted and downloadable', async () => {
  const note = await publish('Asha', { tags: ['C', 'C', ' exam '], university: 'VTU', semester: 'Semester 1' });
  assert.deepEqual(note.tags, ['C', 'exam']);
  const list = await call('GET', '/api/notes');
  assert.equal(list.body.total, 1);
  assert.equal(list.body.notes[0].author, 'Asha');

  const download = await call('POST', `/api/notes/${note.id}/download`);
  const file = await fetch(base + download.body.url);
  assert.equal(await file.text(), 'hello');
  assert.deepEqual((await call('GET', '/api/stats')).body, { notes: 1, subjects: 1, downloads: 1 });
  const board = (await call('GET', '/api/leaderboard')).body;
  assert.deepEqual(board.uploaders, [{ name: 'Asha', uploads: 1 }]);
  assert.equal(board.notes[0].downloads, 1);
});

test('a note can carry a YouTube video, and only a YouTube video', async () => {
  const id = 'dQw4w9WgXcQ';
  for (const videoLink of [`https://www.youtube.com/watch?v=${id}&t=30s`, `https://youtu.be/${id}?si=abc`, `m.youtube.com/shorts/${id}`, `https://youtube.com/live/${id}`]) {
    const note = await publish('Asha', { videoLink });
    assert.equal(note.videoId, id, videoLink);
  }
  assert.equal((await publish('Asha')).videoId, '');
  assert.equal((await call('GET', '/api/notes')).body.notes.filter(n => n.videoId === id).length, 4);

  const uploadId = await startUpload('Asha');
  for (const videoLink of ['https://evil.example/watch?v=' + id, 'https://youtube.com.evil.example/watch?v=' + id, 'javascript:alert(1)',
    'https://www.youtube.com/@channel', 'https://youtu.be/"><script>', 'hello', 5]) {
    const res = await call('POST', '/api/notes', { as: 'Asha', body: { uploadId, title: 'T', subject: 'DSA', topic: 'T', videoLink } });
    assert.equal(res.status, 400, String(videoLink));
  }
});

test('login tokens are checked', async () => {
  const body = { fileName: 'a.pdf', size: 5 };
  assert.equal((await call('POST', '/api/uploads', { body })).status, 401);
  for (const auth of [
    'nonsense',
    await token('a', { key: otherKeys.privateKey }),
    await token('a', { audience: 'another-project' }),
    await token('a', { expires: '-1h' }),
  ]) assert.equal((await call('POST', '/api/uploads', { body, auth })).status, 401);
});

test('email addresses are never shown as the author', async () => {
  const auth = await token('zoe');
  await call('POST', '/api/uploads', { auth, body: { fileName: 'a.txt', size: 1 } });
  assert.equal((await db.query('select name from users')).rows[0].name, 'Student');
  await call('POST', '/api/uploads', { as: 'zoe', body: { fileName: 'a.txt', size: 1 } });
  await call('POST', '/api/uploads', { auth, body: { fileName: 'a.txt', size: 1 } });
  assert.equal((await db.query('select name from users')).rows[0].name, 'zoe');
});

test('bad uploads are refused', async () => {
  for (const body of [
    { fileName: 'page.html', size: 5 }, { fileName: 'x.constructor', size: 5 }, { fileName: 'pdf', size: 5 },
    { fileName: 'a.pdf', size: 0 }, { fileName: 'a.pdf', size: 21 * 1024 * 1024 }, { fileName: 'a.pdf', size: '5' }, {},
  ]) assert.equal((await call('POST', '/api/uploads', { as: 'a', body })).status, 400, JSON.stringify(body));
});

test('a note needs a finished upload that belongs to its author', async () => {
  const fields = { title: 'T', subject: 'DSA', topic: 'X' };
  const started = await call('POST', '/api/uploads', { as: 'a', body: { fileName: 'a.txt', size: 1 } });
  assert.equal((await call('POST', '/api/notes', { as: 'a', body: { ...fields, uploadId: started.body.uploadId } })).status, 409);

  const uploadId = await startUpload('a');
  assert.equal((await call('POST', '/api/notes', { as: 'b', body: { ...fields, uploadId } })).status, 404);
  assert.equal((await call('POST', '/api/notes', { as: 'a', body: { ...fields, uploadId, subject: '123' } })).status, 400);
  const twice = await Promise.all([1, 2].map(() => call('POST', '/api/notes', { as: 'a', body: { ...fields, uploadId } })));
  assert.equal(twice.filter(r => r.status === 201).length, 1);
  assert.equal((await call('GET', '/api/stats')).body.notes, 1);
});

test('each person has one rating per note, and none on their own', async () => {
  const { id } = await publish('a');
  const rate = (as, stars) => call('PUT', `/api/notes/${id}/rating`, { as, body: { stars } });
  assert.equal((await rate('a', 5)).status, 403);
  assert.equal((await rate('b', 6)).status, 400);
  assert.equal((await rate('b', 2.5)).status, 400);
  await rate('b', 1);
  await rate('b', 5);
  const { body } = await rate('c', 4);
  assert.equal(body.stars, 4.5);
  assert.equal(body.ratingCount, 2);
});

test('only the author can delete a note, and its file goes too', async () => {
  const before = (await readdir(dir)).length;
  const { id } = await publish('a');
  await call('PUT', `/api/notes/${id}/rating`, { as: 'b', body: { stars: 5 } });
  assert.equal((await call('DELETE', `/api/notes/${id}`)).status, 401);
  assert.equal((await call('DELETE', `/api/notes/${id}`, { as: 'b' })).status, 403);
  assert.equal((await call('DELETE', `/api/notes/${id}`, { as: 'a' })).status, 204);
  assert.equal((await call('DELETE', `/api/notes/${id}`, { as: 'a' })).status, 404);
  assert.equal((await readdir(dir)).length, before);
});

test('students can add a subject, and spelling it in another case does not make a second one', async () => {
  const usual = (await call('GET', '/api/subjects')).body;
  assert.ok(usual.includes('Maths'));
  assert.equal((await publish('a', { subject: ' maths ' })).subject, 'Maths');
  const first = await publish('a', { subject: 'Organic  Chemistry' });
  assert.equal(first.subject, 'Organic Chemistry');
  const second = await publish('b', { subject: 'organic chemistry' });
  assert.equal(second.subject, 'Organic Chemistry');
  assert.deepEqual((await call('GET', '/api/subjects')).body, [...usual, 'Organic Chemistry']);
  assert.equal((await call('GET', '/api/notes?subject=Organic%20Chemistry')).body.total, 2);
  assert.equal((await call('GET', '/api/stats')).body.subjects, 2);
  const uploadId = await startUpload('a');
  for (const subject of ['', '   ', '!!', 'x'.repeat(41), 5]) {
    assert.equal((await call('POST', '/api/notes', { as: 'a', body: { uploadId, title: 'T', subject, topic: 'T' } })).status, 400);
  }

  await call('DELETE', `/api/notes/${first.id}`, { as: 'a' });
  await call('DELETE', `/api/notes/${second.id}`, { as: 'b' });
  assert.deepEqual((await call('GET', '/api/subjects')).body, usual);
});

test('search, subject filter and sorting', async () => {
  const a = await publish('a', { title: '100% Trees', tags: ['graph'] });
  const b = await publish('a', { title: 'Optics', subject: 'Physics' });
  const titles = async qs => (await call('GET', `/api/notes?${qs}`)).body.notes.map(n => n.title);
  assert.deepEqual(await titles('q=TREES'), ['100% Trees']);
  assert.deepEqual(await titles('q=graph'), ['100% Trees']);
  assert.deepEqual(await titles('q=%25'), ['100% Trees']);
  assert.deepEqual(await titles('q=_'), []);
  assert.deepEqual(await titles("q=' or 1=1 --"), []);
  assert.deepEqual(await titles('subject=Physics'), ['Optics']);
  assert.deepEqual(await titles('sort=newest'), ['Optics', '100% Trees']);
  await call('POST', `/api/notes/${a.id}/download`);
  assert.deepEqual(await titles('sort=downloads'), ['100% Trees', 'Optics']);
  await call('PUT', `/api/notes/${b.id}/rating`, { as: 'b', body: { stars: 3 } });
  assert.deepEqual(await titles('sort=rating'), ['Optics', '100% Trees']);
  assert.equal((await titles('sort=constructor&page=-1&q[]=x')).length, 2);
});

test('pages do not overlap and the daily upload limit holds', async () => {
  const ids = [];
  for (let i = 0; i < 30; i++) ids.push((await publish('a', { title: `N${i}` })).id);
  assert.equal((await call('POST', '/api/uploads', { as: 'a', body: { fileName: 'a.txt', size: 1 } })).status, 429);
  const one = (await call('GET', '/api/notes')).body;
  const two = (await call('GET', '/api/notes?page=2')).body;
  assert.equal(one.hasMore, true);
  assert.equal(two.hasMore, false);
  assert.deepEqual([...one.notes, ...two.notes].map(n => n.id).sort(), ids.sort());
});

test('errors are plain JSON', async () => {
  assert.equal((await call('GET', '/api/nope')).status, 404);
  assert.equal((await call('POST', '/api/notes/not-an-id/download')).status, 404);
  const res = await fetch(`${base}/api/uploads`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
  assert.equal(res.status, 400);
  assert.ok((await res.json()).error);
});

test('saved notes and my notes belong to one person', async () => {
  const a = await publish('a', { title: 'From A' });
  await publish('b', { title: 'From B' });
  const titles = async (view, as) => (await call('GET', `/api/notes?view=${view}`, { as })).body.notes.map(n => n.title);
  assert.equal((await call('GET', '/api/notes?view=mine')).status, 401);
  assert.equal((await call('PUT', `/api/notes/${a.id}/save`)).status, 401);
  assert.equal((await call('PUT', `/api/notes/${a.id}/save`, { as: 'b' })).status, 204);
  assert.equal((await call('PUT', `/api/notes/${a.id}/save`, { as: 'b' })).status, 204);
  assert.deepEqual(await titles('saved', 'b'), ['From A']);
  assert.deepEqual(await titles('saved', 'a'), []);
  assert.deepEqual(await titles('mine', 'b'), ['From B']);
  assert.equal((await call('GET', `/api/notes/${a.id}`, { as: 'b' })).body.saved, true);
  assert.equal((await call('GET', `/api/notes/${a.id}`)).body.saved, false);
  await call('DELETE', `/api/notes/${a.id}/save`, { as: 'b' });
  assert.deepEqual(await titles('saved', 'b'), []);
});

test('the AI helper needs a login, sees the note, and has a daily limit', async () => {
  const note = await publish('a', { title: 'Heaps' });
  let seen;
  askAi = async input => { seen = input; return 'Because'; };
  assert.equal((await call('POST', '/api/ask', { body: { question: 'Why?' } })).status, 401);
  assert.equal((await call('POST', '/api/ask', { as: 'b', body: { question: ' ' } })).status, 400);
  assert.equal((await call('POST', '/api/ask', { as: 'b', body: { question: 'x', history: [{ role: 'system', text: 'x' }] } })).status, 400);
  const first = await call('POST', '/api/ask', { as: 'b', body: { question: 'Why?', noteId: note.id, history: [{ role: 'student', text: 'Hi' }] } });
  assert.deepEqual(first.body, { answer: 'Because', left: 19 });
  assert.equal(seen.note.title, 'Heaps');
  assert.equal(seen.history.length, 1);

  askAi = async () => { throw new Error('down'); };
  const failed = await call('POST', '/api/ask', { as: 'b', body: { question: 'Why?' } });
  assert.equal(failed.status, 502);
  assert.ok(!failed.body.error.includes('down'));

  askAi = async () => 'ok';
  const rest = await Promise.all(Array.from({ length: 22 }, () => call('POST', '/api/ask', { as: 'b', body: { question: 'Why?' } })));
  assert.equal(rest.filter(r => r.status === 200).length, 19); // the failed question was given back
  assert.equal(rest.filter(r => r.status === 429).length, 3);
  assert.equal((await call('POST', '/api/ask', { as: 'c', body: { question: 'Why?' } })).status, 200);
});

test('only the verified owner gets past the admin check', async () => {
  const { id } = await publish('a');
  const routes = [['GET', '/api/admin/stats'], ['GET', '/api/admin/users'], ['PUT', '/api/admin/users/a/block'], ['DELETE', '/api/admin/users/a/block'],
    ['PUT', `/api/admin/notes/${id}/pin`], ['DELETE', `/api/admin/notes/${id}/pin`], ['GET', '/API/Admin/stats']];
  const unverified = await token('fake', { email: 'owner@example.com', verified: false });
  const forged = await token('fake', { email: 'owner@example.com', key: otherKeys.privateKey });
  for (const [method, url] of routes) {
    assert.equal((await call(method, url)).status, 401, url);
    assert.equal((await call(method, url, { as: 'b' })).status, 403, url);
    assert.equal((await call(method, url, { auth: unverified })).status, 403, url);
    assert.equal((await call(method, url, { auth: forged })).status, 401, url);
    assert.ok((await call(method, url, { as: 'owner' })).status < 300, url);
  }
  assert.equal((await call('DELETE', `/api/notes/${id}`, { auth: unverified })).status, 403);
  assert.deepEqual((await call('GET', '/api/me', { as: 'b' })).body, { admin: false, blocked: false, questionsPerDay: 20 });
  assert.deepEqual((await call('GET', '/api/me', { as: 'owner' })).body, { admin: true, blocked: false, questionsPerDay: 100 });
});

test('nobody is the owner when no owner is set', async () => {
  const app = createApp({ db, files: localFiles(dir), verifyToken: async () => ({ id: 'x', name: 'X', email: '' }) });
  const other = await new Promise(resolve => { const s = app.listen(0, () => resolve(s)); });
  try {
    const res = await fetch(`http://localhost:${other.address().port}/api/admin/stats`, { headers: { Authorization: 'Bearer x' } });
    assert.equal(res.status, 403);
  } finally { other.close(); }
});

test('the owner can delete any note, and its file goes too', async () => {
  const before = (await readdir(dir)).length;
  const { id } = await publish('a');
  assert.equal((await call('DELETE', `/api/notes/${id}`, { as: 'owner' })).status, 204);
  assert.equal((await call('GET', `/api/notes/${id}`)).status, 404);
  assert.equal((await readdir(dir)).length, before);
});

test('pinned notes lead the normal list only', async () => {
  const first = await publish('a', { title: 'First' });
  await publish('a', { title: 'Second' });
  const third = await publish('b', { title: 'Third' });
  const titles = async (qs = '', as) => (await call('GET', `/api/notes?${qs}`, { as })).body.notes.map(n => n.title);
  await call('POST', `/api/notes/${third.id}/download`);
  assert.equal((await call('PUT', `/api/admin/notes/${first.id}/pin`, { as: 'owner' })).status, 204);
  assert.deepEqual(await titles(), ['First', 'Third', 'Second']);
  assert.deepEqual(await titles('sort=downloads'), ['Third', 'Second', 'First']);
  assert.deepEqual(await titles('view=mine', 'a'), ['Second', 'First']);
  assert.deepEqual(await titles('author=b'), ['Third']);
  assert.equal((await call('GET', `/api/notes/${first.id}`)).body.pinned, true);
  await call('DELETE', `/api/admin/notes/${first.id}/pin`, { as: 'owner' });
  assert.deepEqual(await titles(), ['Third', 'Second', 'First']);
  assert.equal((await call('PUT', '/api/admin/notes/nope/pin', { as: 'owner' })).status, 404);
});

test('a blocked user can read but not change anything until unblocked', async () => {
  const note = await publish('a');
  const other = await publish('b');
  const uploadId = await startUpload('b');
  assert.equal((await call('PUT', '/api/admin/users/b/block', { as: 'owner' })).status, 204);
  const attempts = [
    ['POST', '/api/uploads', { fileName: 'a.txt', size: 1 }], ['POST', '/api/notes', { uploadId, title: 'T', subject: 'DSA', topic: 'T' }],
    ['PUT', `/api/notes/${note.id}/rating`, { stars: 1 }], ['PUT', `/api/notes/${note.id}/save`], ['DELETE', `/api/notes/${other.id}`],
    ['DELETE', `/api/notes/${note.id}/save`], ['POST', '/api/ask', { question: 'Why?' }],
  ];
  for (const [method, url, body] of attempts) assert.equal((await call(method, url, { as: 'b', body })).status, 403, url);
  assert.equal((await call('GET', '/api/notes', { as: 'b' })).status, 200);
  assert.equal((await call('GET', '/api/me', { as: 'b' })).body.blocked, true);
  const { users } = (await call('GET', '/api/admin/users?q=B', { as: 'owner' })).body;
  assert.deepEqual(users.map(u => [u.id, u.blocked, u.notes]), [['b', true, 1]]);

  assert.equal((await call('DELETE', '/api/admin/users/b/block', { as: 'owner' })).status, 204);
  assert.equal((await call('POST', '/api/uploads', { as: 'b', body: { fileName: 'a.txt', size: 1 } })).status, 201);
  assert.equal((await call('PUT', '/api/admin/users/owner/block', { as: 'owner' })).status, 400);
  assert.equal((await call('PUT', '/api/admin/users/nobody/block', { as: 'owner' })).status, 404);
});

test('the owner gets more AI questions, and the numbers add up', async () => {
  askAi = async () => 'ok';
  const { id } = await publish('a');
  await call('POST', `/api/notes/${id}/download`);
  const ask = as => call('POST', '/api/ask', { as, body: { question: 'Why?' } });
  assert.equal((await ask('b')).body.left, 19);
  for (let i = 0; i < 20; i++) await ask('owner');
  assert.equal((await ask('owner')).body.left, 79);
  await call('PUT', '/api/admin/users/b/block', { as: 'owner' });
  assert.deepEqual((await call('GET', '/api/admin/stats', { as: 'owner' })).body,
    { users: 3, blocked: 1, notes: 1, reported: 0, downloads: 1, questions: 22, questionsToday: 22 });
});

test('the AI helper reads the file of the note that is open', async () => {
  const note = await publish('a');
  let seen;
  askAi = async input => { seen = input; return 'ok'; };
  await call('POST', '/api/ask', { as: 'b', body: { question: 'Why?', noteId: note.id } });
  assert.equal(seen.file.mime, 'text/plain');
  assert.equal(seen.file.data.toString(), 'hello');
  await call('POST', '/api/ask', { as: 'b', body: { question: 'Why?' } });
  assert.ok(!seen.file);
});

test('a summary and a quiz are made once and shared, and only making them counts', async () => {
  const { id } = await publish('a');
  const quiz = [{ question: 'Q', options: ['1', '2', '3', '4'], answer: 2, explanation: 'E' }];
  let made = 0;
  summarise = async ({ file }) => { made++; return `About ${file.data}`; };
  makeQuiz = async () => { made++; return quiz; };
  assert.equal((await call('POST', `/api/notes/${id}/summary`)).status, 401);
  assert.deepEqual((await call('POST', `/api/notes/${id}/summary`, { as: 'b' })).body, { summary: 'About hello', left: 19 });
  assert.deepEqual((await call('POST', `/api/notes/${id}/summary`, { as: 'c' })).body, { summary: 'About hello' });
  assert.deepEqual((await call('POST', `/api/notes/${id}/quiz`, { as: 'b' })).body, { quiz, left: 18 });
  assert.deepEqual((await call('POST', `/api/notes/${id}/quiz`, { as: 'b' })).body, { quiz });
  assert.equal(made, 2);
  assert.equal((await call('POST', `/api/notes/${id}/quiz`, { as: 'b', body: { fresh: true } })).body.left, 17);
  assert.equal(made, 3);

  const other = await publish('a');
  makeQuiz = async () => [];
  assert.equal((await call('POST', `/api/notes/${other.id}/quiz`, { as: 'b' })).status, 422);
  makeQuiz = async () => { throw new Error('down'); };
  assert.equal((await call('POST', `/api/notes/${other.id}/quiz`, { as: 'b' })).status, 502);
  makeQuiz = async () => quiz;
  assert.equal((await call('POST', `/api/notes/${other.id}/quiz`, { as: 'b' })).body.left, 16); // both failures were given back
});

test('comments can be read by everyone and deleted by their writer or the owner', async () => {
  const { id } = await publish('a');
  const url = `/api/notes/${id}/comments`;
  const list = async as => (await call('GET', url, { as })).body.comments;
  assert.equal((await call('POST', url, { body: { text: 'Hi' } })).status, 401);
  assert.equal((await call('POST', url, { as: 'b', body: { text: ' ' } })).status, 400);
  assert.equal((await call('POST', url, { as: 'b', body: { text: 'Is page 2 right?' } })).status, 204);
  assert.equal((await call('POST', url, { as: 'a', body: { text: 'Yes' } })).status, 204);
  assert.deepEqual((await list('b')).map(c => [c.author, c.text, c.byUploader, c.mine]),
    [['a', 'Yes', true, false], ['b', 'Is page 2 right?', false, true]]);
  assert.equal((await call('GET', `/api/notes/${id}`)).body.commentCount, 2);

  const [reply, question] = await list();
  assert.equal((await call('DELETE', `/api/comments/${question.id}`, { as: 'c' })).status, 403);
  assert.equal((await call('DELETE', `/api/comments/${question.id}`, { as: 'b' })).status, 204);
  assert.equal((await call('DELETE', `/api/comments/${question.id}`, { as: 'b' })).status, 404);
  assert.equal((await call('DELETE', `/api/comments/${reply.id}`, { as: 'owner' })).status, 204);
  assert.deepEqual(await list(), []);
});

test('a request is answered by a note, and opens again when that note goes', async () => {
  const ask = title => call('POST', '/api/requests', { as: 'a', body: { title, subject: 'OS' } });
  const list = async as => (await call('GET', '/api/requests', { as })).body.requests;
  assert.equal((await call('POST', '/api/requests', { body: { title: 'x' } })).status, 401);
  assert.equal((await ask('')).status, 400);
  await ask('Deadlocks');
  await ask('Paging');
  const deadlocks = (await list('a')).find(r => r.title === 'Deadlocks');
  assert.equal(deadlocks.mine, true);
  const note = await publish('b', { requestId: deadlocks.id });
  assert.deepEqual((await list()).map(r => [r.title, r.noteId]), [['Paging', null], ['Deadlocks', note.id]]);
  await publish('c', { requestId: deadlocks.id });
  assert.equal((await list())[1].noteId, note.id); // the first answer stays
  await call('DELETE', `/api/notes/${note.id}`, { as: 'b' });
  assert.ok((await list()).every(r => r.noteId === null));

  assert.equal((await call('DELETE', `/api/requests/${deadlocks.id}`, { as: 'b' })).status, 403);
  assert.equal((await call('DELETE', `/api/requests/${deadlocks.id}`, { as: 'a' })).status, 204);
  for (let i = 0; i < 4; i++) assert.equal((await ask(`R${i}`)).status, 204);
  assert.equal((await ask('one too many')).status, 429);
});

test('previous year papers have their own list with a university and a year', async () => {
  const universities = (await call('GET', '/api/universities')).body;
  await publish('a', { title: 'A note' });
  const paper = await publish('a', { kind: 'paper', title: '', topic: '', subject: 'DBMS', university: 'VTU', examYear: 2023 });
  assert.equal(paper.title, 'DBMS question paper 2023');
  await publish('b', { kind: 'paper', title: 'Newer', topic: '', subject: 'OS', university: 'vtu', examYear: 2024 });
  await publish('b', { kind: 'paper', title: 'Other', topic: '', subject: 'OS', university: 'SPPU', examYear: 2022 });
  const titles = async (qs, as) => (await call('GET', `/api/notes?${qs}`, { as })).body.notes.map(n => n.title);
  assert.deepEqual(await titles(''), ['A note']);
  assert.deepEqual(await titles('kind=paper&sort=year'), ['Newer', 'DBMS question paper 2023', 'Other']);
  assert.deepEqual(await titles('kind=paper&sort=year&university=vtu'), ['Newer', 'DBMS question paper 2023']);
  assert.deepEqual(await titles('kind=paper&university=VTU&subject=OS'), ['Newer']);
  assert.deepEqual(await titles('view=mine', 'a'), ['DBMS question paper 2023', 'A note']);
  assert.equal((await titles('kind=all')).length, 4);
  assert.deepEqual((await call('GET', '/api/universities')).body, universities);

  const uploadId = await startUpload('a');
  const body = { uploadId, kind: 'paper', subject: 'OS', university: 'VTU', examYear: 2024 };
  for (const wrong of [{ examYear: undefined }, { examYear: '2024' }, { examYear: 1800 }, { university: '' }, { kind: 'book' }]) {
    assert.equal((await call('POST', '/api/notes', { as: 'a', body: { ...body, ...wrong } })).status, 400, JSON.stringify(wrong));
  }
});

test('reported notes reach the owner, who keeps or deletes them', async () => {
  const { id } = await publish('a');
  const report = (as, body) => call('PUT', `/api/notes/${id}/report`, { as, body });
  const reports = async () => (await call('GET', '/api/admin/reports', { as: 'owner' })).body;
  assert.equal((await report(undefined, { reason: 'wrong' })).status, 401);
  assert.equal((await report('a', { reason: 'wrong' })).status, 403);
  assert.equal((await report('b', { reason: 'nonsense' })).status, 400);
  assert.equal((await report('b', { reason: 'other' })).status, 400);
  await report('b', { reason: 'wrong' });
  await report('b', { reason: 'copied', details: 'From a book' });
  await report('c', { reason: 'unreadable' });
  const [note] = await reports();
  assert.equal(note.count, 2);
  assert.deepEqual(note.reports, [{ reason: 'unreadable', details: '', by: 'c' }, { reason: 'copied', details: 'From a book', by: 'b' }]);
  assert.equal((await call('GET', '/api/admin/stats', { as: 'owner' })).body.reported, 1);

  assert.equal((await call('GET', '/api/admin/reports', { as: 'b' })).status, 403);
  assert.equal((await call('DELETE', `/api/admin/notes/${id}/reports`, { as: 'b' })).status, 403);
  assert.equal((await call('DELETE', `/api/admin/notes/${id}/reports`, { as: 'owner' })).status, 204);
  assert.deepEqual(await reports(), []);
  assert.equal((await call('GET', `/api/notes/${id}`)).status, 200);
});

test('a blocked user cannot comment, request, report or use the AI on a note', async () => {
  const { id } = await publish('a');
  await call('GET', '/api/me', { as: 'b' });
  await call('PUT', '/api/admin/users/b/block', { as: 'owner' });
  for (const [method, url, body] of [
    ['POST', `/api/notes/${id}/comments`, { text: 'x' }], ['POST', '/api/requests', { title: 'x' }], ['PUT', `/api/notes/${id}/report`, { reason: 'wrong' }],
    ['POST', `/api/notes/${id}/summary`], ['POST', `/api/notes/${id}/quiz`], ['DELETE', `/api/comments/${id}`], ['DELETE', `/api/requests/${id}`],
  ]) assert.equal((await call(method, url, { as: 'b', body })).status, 403, url);
});

test('students can add a university or subject in a note or a request, without duplicates', async () => {
  const names = async list => (await call('GET', `/api/${list}`)).body;
  const usual = await names('universities');
  assert.equal((await publish('a', { university: ' vtu ' })).university, 'VTU');
  assert.equal((await publish('a', { university: 'du' })).university, 'Delhi University (DU)');
  assert.equal((await publish('a', { university: 'delhi university' })).university, 'Delhi University (DU)');
  assert.equal((await publish('a')).university, '');
  assert.deepEqual(await names('universities'), usual);

  await call('POST', '/api/requests', { as: 'b', body: { title: 'Bonds', subject: 'Chemistry', university: 'Bangalore  University' } });
  const [request] = (await call('GET', '/api/requests')).body.requests;
  assert.equal(request.university, 'Bangalore University');
  const note = await publish('a', { subject: 'chemistry', university: 'bangalore university' });
  assert.deepEqual([note.subject, note.university], ['Chemistry', 'Bangalore University']);
  assert.deepEqual(await names('universities'), [...usual, 'Bangalore University']);
  assert.ok((await names('subjects')).includes('Chemistry'));
  assert.equal((await call('POST', '/api/requests', { as: 'b', body: { title: 'x', university: '!!' } })).status, 400);

  await call('DELETE', `/api/notes/${note.id}`, { as: 'a' });
  await call('DELETE', `/api/requests/${request.id}`, { as: 'b' });
  assert.deepEqual(await names('universities'), usual);
});
