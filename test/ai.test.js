import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { geminiHelper, readQuiz } from '../server/ai.js';

// Stands in for Google, so the tests need no key.
let server, ai, reply;
const seen = [];

before(async () => {
  server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push(JSON.parse(body));
    const { status = 200, text } = reply(seen.at(-1));
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(status === 200
      ? { id: 'x', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text }] }] }
      : { error: { message: 'no' } }));
  });
  await new Promise(resolve => server.listen(0, resolve));
  ai = geminiHelper('key', ['first', 'second'], { httpOptions: { baseUrl: `http://localhost:${server.address().port}` } });
});
after(() => server.close());

const question = { question: 'Why?', options: ['a', 'b', 'c', 'd'], answer: 1, explanation: 'Because' };

test('each kind of file is sent to Gemini in a form it can read', async () => {
  reply = () => ({ text: 'ok' });
  const data = Buffer.from('file');
  const send = async mime => {
    assert.equal(await ai.summary({ note: { title: 'T' }, file: { mime, data } }), 'ok');
    return seen.at(-1).input.at(-1).content[0];
  };
  assert.deepEqual(await send('application/pdf'), { type: 'document', mime_type: 'application/pdf', data: data.toString('base64') });
  assert.deepEqual(await send('image/jpeg'), { type: 'image', mime_type: 'image/jpeg', data: data.toString('base64') });
  assert.match((await send('text/plain')).text, /file$/);
});

test('the second model answers when the first one fails', async () => {
  reply = body => (body.model === 'first' ? { status: 429 } : { text: JSON.stringify({ questions: [question] }) });
  assert.deepEqual(await ai.quiz({ note: {}, file: { mime: 'image/png', data: Buffer.from('x') } }), [question]);
  assert.equal(seen.at(-1).response_format.mime_type, 'application/json');
});

test('broken quiz questions are dropped', () => {
  const bad = [{ ...question, answer: 4 }, { ...question, options: ['a', 'b', 'c'] }, { ...question, options: ['a', 'a', 'b', 'c'] }, { ...question, question: '' }, null];
  assert.deepEqual(readQuiz(JSON.stringify({ questions: [...bad, question] })), [question]);
  assert.throws(() => readQuiz('{}'));
});
