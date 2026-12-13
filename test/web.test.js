import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { get } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { createTutor } from '../src/tutor.js';
import { createWebSessions } from '../src/web-sessions.js';
import { createProgress } from '../src/progress.js';

const sources = Array.from({ length: 4 }, (_, i) => ({ topic: 'rag', title: 'Retrieval ' + i,
  text: ['Retrieval', 'Documents', 'Embeddings', 'Generation'][i] + ' connects a language model to relevant knowledge from a trusted collection of documents. Use the resulting context to ground the response.',
  repo: 'example/course', url: 'https://github.com/example/course/blob/main/lesson.md' }));

async function setup(t, sessionOptions) {
  const webSessions = createWebSessions(sessionOptions);
  const tutor = createTutor({ retrieve: async (_query, topic) => sources.map((source) => ({ ...source, topic })), webSessions });
  const server = createApp({ tutor, webSessions }).listen(0, '127.0.0.1');
  await once(server, 'listening'); t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  async function browser() {
    const response = await fetch(base + '/api/web/session');
    const cookie = response.headers.get('set-cookie').split(';')[0];
    return { cookie, state: await response.json(),
      get: async () => (await fetch(base + '/api/web/session', { headers: { cookie } })).json(),
      post: (route, body, headers = {}) => fetch(base + '/api/web/' + route, { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }),
    };
  }
  return { tutor, browser, base };
}

test('browser identity persists and isolates profiles; quiz snapshots never reveal answers', async (t) => {
  const { browser } = await setup(t);
  const first = await browser(); const second = await browser();
  assert.match(first.cookie, /^tutor_session=[a-f0-9]{64}$/);
  assert.equal(first.state.profile.xp, 0);
  assert.equal(first.state.profile.levels.length, 15);
  const data = await (await first.post('message', { message: 'quiz rag' })).json();
  assert.equal(data.quiz.options.length, 4);
  assert.equal(data.quiz.answer, undefined);
  assert.equal(data.quiz.sources, undefined);
  const graded = await (await first.post('message', { message: 'A', expectedRevision: data.revision })).json();
  assert.equal(graded.quiz.at, 1);
  assert.ok(graded.profile.xp > 0);
  assert.equal((await first.get()).profile.xp, graded.profile.xp);
  assert.equal((await second.get()).profile.xp, 0);
  assert.equal((await second.get()).quiz, null);
});

test('one-time WhatsApp pairing continues the exact quiz, XP, and subsequent WhatsApp state', async (t) => {
  const { tutor, browser } = await setup(t);
  const id = 'whatsapp:123456789';
  await tutor.reply(id, 'learn rag');
  await tutor.reply(id, 'ready');
  await tutor.reply(id, 'A');
  const before = tutor.state(id);
  const [reply] = await tutor.reply(id, 'website');
  const code = reply.match(/code: ([A-F0-9]{10})/)[1];
  const web = await browser();
  assert.equal((await web.post('link', { code: '123456789' })).status, 400);
  const response = await web.post('link', { code });
  const linked = await response.json();
  assert.equal(response.status, 200);
  assert.equal(linked.linked, true);
  assert.equal(JSON.stringify(linked).includes('123456789'), false);
  assert.deepEqual(linked.quiz, before.quiz);
  assert.equal(linked.profile.xp, before.profile.xp);
  assert.equal((await (await browser()).post('link', { code })).status, 400);
  await web.post('message', { message: 'B', expectedRevision: linked.revision });
  assert.equal(tutor.state(id).quiz.at, 2);
  assert.equal(tutor.state(id).profile.xp, (await web.get()).profile.xp);
});

test('browser learners can finish a chatbot lesson quiz, skip to testing, and switch topics', async (t) => {
  const { browser } = await setup(t);
  const learner = await browser();
  let revision = learner.state.revision;
  const send = async (message) => {
    const response = await learner.post('message', { message, expectedRevision: revision });
    assert.equal(response.status, 200);
    const data = await response.json();
    revision = data.revision;
    return data;
  };
  assert.equal(Object.keys(learner.state.topics).length, 10);
  assert.equal(learner.state.topics.chatbots, 'Chatbots');
  const taught = await send('learn chatbots');
  assert.match(taught.lesson.text, /From the curated courses/);
  assert.equal(taught.lesson.topic, 'chatbots');
  assert.equal(taught.quiz, null);
  const ready = await send('ready');
  assert.equal(ready.lesson, null);
  assert.equal(ready.quiz.topic, 'chatbots');
  assert.equal(ready.quiz.at, 0);
  for (const answer of ['B', 'C', 'D']) await send(answer);
  assert.deepEqual((await learner.get()).score, { correct: 3, answered: 3, completed: 1 });
  assert.equal((await learner.get()).quiz, null);
  const direct = await send('quiz agents');
  assert.equal(direct.lesson, null);
  assert.equal(direct.quiz.topic, 'agents');
  assert.equal((await send('B')).quiz.at, 1);
  const switched = await send('quiz chatbots');
  assert.equal(switched.lesson, null);
  assert.equal(switched.quiz.topic, 'chatbots');
  assert.equal(switched.quiz.at, 0);
  const next = await send('learn rag');
  assert.equal(next.lesson.topic, 'rag');
  assert.equal(next.quiz, null);
});

test('codes expire, replacement revokes older codes, and browser credentials are hashed on disk', () => {
  let now = 1000;
  const path = join(mkdtempSync(join(tmpdir(), 'tutor-web-')), 'sessions.json');
  const store = createWebSessions({ path, now: () => now });
  const web = store.open();
  const first = store.issue('whatsapp:12345');
  const second = store.issue('whatsapp:12345');
  assert.equal(store.link(web.token, first), false);
  now += 600_001;
  assert.equal(store.link(web.token, second), false);
  const code = store.issue('whatsapp:12345');
  assert.equal(store.link(web.token, code), true);
  assert.equal(readFileSync(path, 'utf8').includes(web.token), false);
  assert.equal(createWebSessions({ path }).open(web.token).id, 'whatsapp:12345');
  assert.notEqual(store.open('guessed-token').id, 'whatsapp:12345');
});

test('stale and simultaneous web answers never grade a question the browser has not seen', async (t) => {
  const { tutor, browser } = await setup(t);
  const id = 'whatsapp:56789';
  await tutor.reply(id, 'quiz rag');
  const [pair] = await tutor.reply(id, 'website');
  const web = await browser();
  const linked = await (await web.post('link', { code: pair.match(/code: ([A-F0-9]{10})/)[1] })).json();
  await tutor.reply(id, 'A');
  const before = tutor.state(id);
  const stale = await web.post('message', { message: 'B', expectedRevision: linked.revision });
  assert.equal(stale.status, 409);
  assert.deepEqual((await stale.json()).quiz, before.quiz);
  assert.deepEqual(tutor.state(id), before);
  const responses = await Promise.all([0, 1].map(() => web.post('message', { message: 'B', expectedRevision: before.revision })));
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
  assert.equal(tutor.state(id).quiz.at, 2);
  assert.equal(tutor.state(id).score.answered, 2);
});

test('a stale ready action cannot award XP or start a quiz for a replacement lesson', async (t) => {
  const { tutor, browser } = await setup(t);
  const id = 'whatsapp:56789';
  await tutor.reply(id, 'learn rag');
  const [pair] = await tutor.reply(id, 'website');
  const web = await browser();
  const linked = await (await web.post('link', { code: pair.match(/code: ([A-F0-9]{10})/)[1] })).json();
  await tutor.reply(id, 'learn agents');
  const before = tutor.state(id);
  const response = await web.post('message', { message: 'ready', expectedRevision: linked.revision });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).lesson.topic, 'agents');
  assert.deepEqual(tutor.state(id), before);
  assert.equal((await web.post('message', { message: 'ready', expectedRevision: before.revision })).status, 200);
  assert.equal(tutor.state(id).quiz.topic, 'agents');
});

test('web API rejects cross-origin writes, invalid messages, and repeated code guesses', async (t) => {
  const { browser } = await setup(t); const web = await browser();
  assert.equal((await web.post('message', { message: 'menu' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await web.post('message', { message: '' })).status, 400);
  assert.equal((await web.post('message', { message: 'x'.repeat(4097) })).status, 400);
  for (let i = 0; i < 5; i++) assert.equal((await web.post('link', { code: 'bad' })).status, 400);
  assert.equal((await web.post('link', { code: 'bad' })).status, 429);
});

test('anonymous session growth is bounded without evicting existing paired credentials', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'tutor-capacity-')), 'sessions.json');
  const store = createWebSessions({ path, maxSessions: 2 });
  const first = store.open();
  store.link(first.token, store.issue('whatsapp:12345'));
  store.open();
  const saved = readFileSync(path, 'utf8');
  assert.throws(() => store.open(), { status: 503 });
  assert.equal(readFileSync(path, 'utf8'), saved);
  assert.equal(store.open(first.token).id, 'whatsapp:12345');
  const restarted = createWebSessions({ path, maxSessions: 2 });
  assert.throws(() => restarted.open(), { status: 503 });
  assert.equal(restarted.open(first.token).linked, true);
});

test('full browser store returns a capacity response while existing browsers continue', async (t) => {
  const { base, browser } = await setup(t, { maxSessions: 1 });
  const existing = await browser();
  const full = await fetch(base + '/api/web/session');
  assert.equal(full.status, 503);
  assert.match((await full.json()).error, /capacity/);
  assert.equal(full.headers.get('set-cookie'), null);
  assert.deepEqual(await existing.get(), existing.state);
});

test('daily snapshot rolls over without awarding XP or carrying stale task counters', () => {
  let now = new Date('2026-12-12T12:00:00Z');
  const progress = createProgress({ now: () => now });
  progress.record('web:test', ['question']);
  const before = progress.snapshot('web:test');
  now = new Date('2026-12-15T12:00:00Z');
  const after = progress.snapshot('web:test');
  assert.equal(after.xp, before.xp);
  assert.equal(after.streak, 0);
  assert.ok(after.tasks.every((task) => task.count === 0));
});

test('public web profiles require HTTPS and receive Secure cookies', async (t) => {
  const { base } = await setup(t);
  const request = (headers) => new Promise((resolve, reject) => {
    get(base + '/api/web/session', { headers }, (response) => { response.resume(); resolve(response); }).on('error', reject);
  });
  const insecure = await request({ host: 'tutor.example' });
  assert.equal(insecure.statusCode, 426);
  assert.equal(insecure.headers['set-cookie'], undefined);
  const secure = await request({ host: 'tutor.example', 'x-forwarded-proto': 'https' });
  assert.equal(secure.statusCode, 200);
  assert.match(secure.headers['set-cookie'][0], /; Secure/);
  assert.match(secure.headers['set-cookie'][0], /; HttpOnly/);
});
