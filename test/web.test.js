import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { createTutor } from '../src/tutor.js';
import { createWebSessions } from '../src/web-sessions.js';
import { createProgress, levels } from '../src/progress.js';

const sources = Array.from({ length: 4 }, (_, i) => ({ topic: 'rag', title: 'Retrieval ' + i,
  text: ['Retrieval', 'Documents', 'Embeddings', 'Generation'][i] + ' connects a language model to relevant knowledge from a trusted collection of documents. Use the resulting context to ground the response.',
  repo: 'example/course', url: 'https://github.com/example/course/blob/main/lesson.md' }));

async function setup(t, { progress, sessionPath } = {}) {
  const webSessions = createWebSessions({ path: sessionPath });
  const tutor = createTutor({ retrieve: async () => sources, webSessions, progress });
  const server = createApp({ tutor, webSessions }).listen(0, '127.0.0.1');
  await once(server, 'listening'); t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  async function browser(existingCookie) {
    const response = await fetch(base + '/api/web/session', { headers: existingCookie ? { cookie: existingCookie } : {} });
    const cookie = response.headers.get('set-cookie').split(';')[0];
    return { cookie, state: await response.json(),
      get: async () => (await fetch(base + '/api/web/session', { headers: { cookie } })).json(),
      post: (route, body, headers = {}) => fetch(base + '/api/web/' + route, { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }),
    };
  }
  return { tutor, browser, base };
}

test('web progression, tasks and streak survive reload, roll over at Lagos midnight, and reset durably', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tutor-web-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let now = new Date('2025-01-07T22:59:00Z');
  const options = { path: join(dir, 'progress.json'), now: () => now };
  const sessionPath = join(dir, 'sessions.json');
  const { browser } = await setup(t, { progress: createProgress(options), sessionPath });
  const web = await browser();
  const send = async (message) => {
    const response = await web.post('message', { message });
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.equal((await send('learn rag')).profile.xp, 0);
  assert.equal((await send('ready')).profile.xp, 12);
  assert.equal((await send('What is RAG?')).profile.xp, 25);
  assert.equal((await send('quiz rag')).profile.xp, 25);
  assert.equal((await send('B')).profile.xp, 30);
  assert.equal((await send('C')).profile.xp, 35);
  const finished = await send('D');
  assert.equal(finished.profile.xp, 85);
  assert.equal(finished.profile.streak, 1);
  assert.equal(finished.profile.rank, 'Amateur');
  assert.equal(finished.score.completed, 1);
  assert.ok(finished.profile.tasks.every(({ count, target }) => count === target));
  assert.equal((await send('What is RAG?')).profile.xp, 88);
  const reload = await browser(web.cookie);
  assert.equal(reload.cookie, web.cookie);
  assert.deepEqual(reload.state, await web.get());
  assert.equal(reload.state.profile.date, '2025-01-07');
  const restarted = await setup(t, { progress: createProgress(options), sessionPath });
  const returned = await restarted.browser(web.cookie);
  assert.equal(returned.cookie, web.cookie);
  assert.deepEqual(returned.state.profile, reload.state.profile);

  now = new Date('2025-01-07T23:00:00Z');
  const rollover = await web.get();
  assert.equal(rollover.profile.date, '2025-01-08');
  assert.equal(rollover.profile.streak, 1);
  assert.equal(rollover.profile.xp, 88);
  assert.ok(rollover.profile.tasks.every(({ count }) => count === 0));
  const secondDay = await send('menu');
  assert.equal(secondDay.profile.streak, 2);
  assert.equal(secondDay.profile.xp, 93);
  assert.equal((await send('menu')).profile.xp, 93);
  now = new Date('2025-01-09T23:00:00Z');
  assert.equal((await web.get()).profile.streak, 0);
  assert.equal((await send('learn rag')).profile.streak, 1);
  assert.equal((await send('ready')).quiz.at, 0);
  const reset = await send('reset');
  const fresh = await browser();
  assert.deepEqual({ ...reset, replies: undefined }, { ...fresh.state, replies: undefined });
  const afterReset = await setup(t, { progress: createProgress(options), sessionPath });
  const reopened = await afterReset.browser(web.cookie);
  assert.equal(reopened.cookie, web.cookie);
  assert.deepEqual(reopened.state, fresh.state);
});

test('playing only quizzes can advance through all fifteen ranks', async () => {
  const progress = createProgress({ now: () => new Date('2025-01-07T12:00:00Z') });
  const tutor = createTutor({ retrieve: async () => sources, progress });
  const id = 'web:test-only';
  const observed = new Set([tutor.state(id).profile.rank]);
  for (let i = 0; i < 210; i++) {
    for (const message of ['quiz rag', 'B', 'C', 'D']) {
      await tutor.reply(id, message);
      observed.add(tutor.state(id).profile.rank);
    }
  }
  assert.deepEqual([...observed], levels.map(({ name }) => name));
  assert.equal(tutor.state(id).profile.xp, 5_285);
  assert.equal(tutor.state(id).profile.nextRank, null);
  assert.equal(tutor.state(id).score.completed, 210);
});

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
  const graded = await (await first.post('message', { message: 'A' })).json();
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
  await web.post('message', { message: 'B' });
  assert.equal(tutor.state(id).quiz.at, 2);
  assert.equal(tutor.state(id).profile.xp, (await web.get()).profile.xp);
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

test('web API rejects cross-origin writes, invalid messages, and repeated code guesses', async (t) => {
  const { browser } = await setup(t); const web = await browser();
  assert.equal((await web.post('message', { message: 'menu' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await web.post('message', { message: '' })).status, 400);
  assert.equal((await web.post('message', { message: 'x'.repeat(4097) })).status, 400);
  for (let i = 0; i < 5; i++) assert.equal((await web.post('link', { code: 'bad' })).status, 400);
  assert.equal((await web.post('link', { code: 'bad' })).status, 429);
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
