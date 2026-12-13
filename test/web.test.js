import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { createTutor } from '../src/tutor.js';
import { createWebSessions } from '../src/web-sessions.js';
import { createProgress } from '../src/progress.js';

const sources = Array.from({ length: 4 }, (_, i) => ({ topic: 'rag', title: 'Retrieval ' + i,
  text: ['Retrieval', 'Documents', 'Embeddings', 'Generation'][i] + ' connects a language model to relevant knowledge from a trusted collection of documents. Use the resulting context to ground the response.',
  repo: 'example/course', url: 'https://github.com/example/course/blob/main/lesson.md' }));

async function setup(t, { now, trustProxy, maxSessions } = {}) {
  const webSessions = createWebSessions({ now, maxSessions });
  const tutor = createTutor({ retrieve: async () => sources, webSessions,
    progress: createProgress({ now: now && (() => new Date(now())) }) });
  const whatsapp = { secret: 'test-webhook-secret', token: 'test-graph-token', phoneId: 'test-number' };
  const sent = new Map();
  const server = createApp({ tutor, webSessions, whatsapp, trustProxy, fetcher: async (_url, { body }) => {
    const { to, text } = JSON.parse(body);
    sent.get(to)(text.body);
    return { ok: true };
  } }).listen(0, '127.0.0.1');
  await once(server, 'listening'); t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  async function browser(headers = {}) {
    const response = await fetch(base + '/api/web/session', { headers });
    const initialCookie = response.headers.get('set-cookie');
    let cookie = initialCookie.split(';')[0];
    return { get cookie() { return cookie; }, initialCookie, state: await response.json(),
      get: async () => (await fetch(base + '/api/web/session', { headers: { ...headers, cookie } })).json(),
      post: async (route, body, extra = {}) => {
        const result = await fetch(base + '/api/web/' + route, {
          method: 'POST', headers: { origin: base, 'content-type': 'application/json', ...headers, cookie, ...extra },
          body: JSON.stringify(body),
        });
        cookie = result.headers.get('set-cookie')?.split(';')[0] ?? cookie;
        return result;
      },
    };
  }
  let messageId = 0;
  async function sendWhatsApp(from, body) {
    const message = { from, id: 'web-test-' + ++messageId, type: 'text', text: { body } };
    const payload = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{
      field: 'messages', value: { metadata: { phone_number_id: whatsapp.phoneId }, messages: [message] },
    }] }] });
    const reply = new Promise((resolve) => sent.set(from, resolve));
    try {
      const response = await fetch(base + '/webhook', { method: 'POST', body: payload, headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': 'sha256=' + createHmac('sha256', whatsapp.secret).update(payload).digest('hex'),
      } });
      assert.equal(response.status, 200);
      const timeout = AbortSignal.timeout(1000);
      return await Promise.race([reply, once(timeout, 'abort').then(() => assert.fail('No WhatsApp reply'))]);
    } finally { sent.delete(from); }
  }
  return { tutor, browser, base, sendWhatsApp };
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
  let time = Date.parse('2026-12-12T12:00:00Z');
  const { tutor, browser, base } = await setup(t, { now: () => time });
  const id = 'whatsapp:123456789';
  await tutor.reply(id, 'learn rag');
  await tutor.reply(id, 'ready');
  await tutor.reply(id, 'A');
  const before = tutor.state(id);
  const [reply] = await tutor.reply(id, 'website');
  const code = reply.match(/code: ([A-F0-9]{10})/)[1];
  const web = await browser();
  const originalCookie = web.cookie;
  assert.equal((await web.post('link', { code: '123456789' })).status, 400);
  const response = await web.post('link', { code });
  const linked = await response.json();
  assert.equal(response.status, 200);
  assert.equal(linked.linked, true);
  assert.equal(JSON.stringify(linked).includes('123456789'), false);
  assert.deepEqual(linked.quiz, before.quiz);
  assert.equal(linked.profile.xp, before.profile.xp);
  assert.notEqual(web.cookie, originalCookie);
  const lateRefresh = await fetch(base + '/api/web/session', { headers: { cookie: originalCookie } });
  assert.equal(lateRefresh.status, 401);
  assert.equal(lateRefresh.headers.get('set-cookie'), null);
  const lateMessage = await fetch(base + '/api/web/message', {
    method: 'POST', headers: { cookie: originalCookie, origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'menu' }),
  });
  assert.equal(lateMessage.status, 401);
  assert.equal(lateMessage.headers.get('set-cookie'), null);
  assert.equal((await web.get()).linked, true);
  assert.equal((await (await browser()).post('link', { code })).status, 400);
  assert.equal((await web.post('message', { message: 'B', expectedRevision: linked.revision })).headers.get('set-cookie'), null);
  assert.equal(tutor.state(id).quiz.at, 2);
  assert.equal(tutor.state(id).profile.xp, (await web.get()).profile.xp);
  time += 5 * 60_000;
  const recovered = await browser({ cookie: originalCookie });
  assert.equal(recovered.state.linked, false);
  assert.notEqual(recovered.cookie, originalCookie);
});

test('a browser with a cookie missing from the session store can recover and pair', async (t) => {
  const previous = await setup(t);
  const stale = await previous.browser();
  const { browser, sendWhatsApp } = await setup(t);
  const recovered = await browser({ cookie: stale.cookie });
  assert.notEqual(recovered.cookie, stale.cookie);
  assert.equal(recovered.state.linked, false);
  const code = (await sendWhatsApp('123456789', 'website')).match(/code: ([A-F0-9]{10})/)[1];
  assert.equal((await recovered.post('link', { code })).status, 200);
  assert.equal((await recovered.get()).linked, true);
});

test('codes expire, replacement revokes older codes, and browser credentials are hashed on disk', (t) => {
  let now = 1000;
  const dir = mkdtempSync(join(tmpdir(), 'tutor-web-'));
  const path = join(dir, 'sessions.json');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = createWebSessions({ path, now: () => now });
  const web = store.open();
  const first = store.issue('whatsapp:12345');
  const second = store.issue('whatsapp:12345');
  assert.equal(store.link(web.token, first), false);
  now += 600_001;
  assert.equal(store.link(web.token, second), false);
  const code = store.issue('whatsapp:12345');
  const linked = store.link(web.token, code);
  assert.equal(linked.linked, true);
  assert.equal(readFileSync(path, 'utf8').includes(linked.token), false);
  assert.equal(createWebSessions({ path }).open(linked.token).id, 'whatsapp:12345');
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
  const { browser, base } = await setup(t); const web = await browser();
  assert.equal((await web.post('message', { message: 'menu' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await web.post('message', { message: 'menu' }, { origin: base.replace('http:', 'https:') })).status, 403);
  assert.equal((await fetch(base + '/api/web/message', { method: 'POST', headers: { cookie: web.cookie } })).status, 403);
  const preflight = await fetch(base + '/api/web/link', { method: 'OPTIONS', headers: {
    origin: 'https://evil.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type',
  } });
  assert.equal(preflight.status, 403);
  assert.equal(preflight.headers.get('access-control-allow-origin'), null);
  assert.equal(preflight.headers.get('set-cookie'), null);
  assert.equal((await web.post('message', { message: '' })).status, 400);
  assert.equal((await web.post('message', { message: 'x'.repeat(4097) })).status, 400);
  for (let i = 0; i < 5; i++) assert.equal((await web.post('link', { code: 'bad' })).status, 400);
  assert.equal((await web.post('link', { code: 'bad' })).status, 429);
});

test('an active WhatsApp lesson, XP, and a multi-day streak continue both ways through pairing', async (t) => {
  let time = Date.parse('2026-12-12T12:00:00Z');
  const { browser, sendWhatsApp } = await setup(t, { now: () => time });
  const from = '123456789';
  await sendWhatsApp(from, 'What is RAG?');
  time += 86_400_000;
  await sendWhatsApp(from, 'learn rag');
  const web = await browser();
  const code = (await sendWhatsApp(from, 'website')).match(/code: ([A-F0-9]{10})/)[1];
  const paired = await (await web.post('link', { code })).json();
  assert.equal(paired.lesson.topic, 'rag');
  assert.equal(paired.profile.streak, 2);
  const quiz = await (await web.post('message', { message: 'ready', expectedRevision: paired.revision })).json();
  assert.equal(quiz.quiz.at, 0);
  assert.equal(quiz.lesson, null);
  assert.ok(quiz.profile.xp >= paired.profile.xp + 12);
  assert.match(await sendWhatsApp(from, 'A'), /Correct!|Not quite/);
  const after = await web.get();
  assert.equal(after.quiz.at, 1);
  assert.equal(after.profile.streak, 2);
  assert.ok(after.profile.xp > quiz.profile.xp);
  assert.match(await sendWhatsApp(from, 'profile'), new RegExp(after.profile.xp + ' total XP'));
});

test('WhatsApp caps new codes per sender without revoking the last code on throttling', async (t) => {
  let time = 0;
  const { browser, sendWhatsApp } = await setup(t, { now: () => time });
  const from = '123456789';
  const codePattern = /code: ([A-F0-9]{10})/;
  assert.match(await sendWhatsApp(from, 'website'), codePattern);
  assert.match(await sendWhatsApp(from, 'website'), codePattern);
  const latest = (await sendWhatsApp(from, 'website')).match(codePattern)[1];
  assert.match(await sendWhatsApp(from, 'website'), /Too many website codes/);
  assert.match(await sendWhatsApp('987654321', 'website'), codePattern);
  assert.equal((await (await browser()).post('link', { code: latest })).status, 200);
  time += 60_000;
  assert.match(await sendWhatsApp(from, 'website'), codePattern);
});

test('session cookies use Secure only for real or trusted HTTPS', async (t) => {
  const direct = await setup(t);
  const insecure = await direct.browser({ 'x-forwarded-proto': 'https' });
  assert.match(insecure.initialCookie, /; Path=\/; .*; HttpOnly; SameSite=Lax$/);
  assert.doesNotMatch(insecure.initialCookie, /; Secure/);
  const proxy = await setup(t, { trustProxy: 'loopback' });
  const secure = await proxy.browser({ 'x-forwarded-proto': 'https', origin: proxy.base.replace('http:', 'https:') });
  assert.match(secure.initialCookie, /; HttpOnly; Secure; SameSite=Lax$/);
  const code = (await proxy.sendWhatsApp('123456789', 'website')).match(/code: ([A-F0-9]{10})/)[1];
  const paired = await secure.post('link', { code });
  assert.equal(paired.status, 200);
  assert.match(paired.headers.get('set-cookie'), /; HttpOnly; Secure; SameSite=Lax$/);
});

test('the website redemption budget also applies across client IPs', async (t) => {
  const { base } = await setup(t, { trustProxy: 'loopback' });
  const link = (ip) => fetch(base + '/api/web/link', { method: 'POST', headers: {
    origin: base, 'x-forwarded-for': ip, 'content-type': 'application/json',
  }, body: '{}' });
  for (let n = 1; n <= 100; n++) assert.equal((await link('192.0.2.' + n)).status, 400);
  const blocked = await link('192.0.2.101');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('set-cookie'), null);
});

test('anonymous session growth is bounded without evicting existing paired credentials', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tutor-capacity-'));
  const path = join(dir, 'sessions.json');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = createWebSessions({ path, maxSessions: 2 });
  const first = store.open();
  store.open();
  const linked = store.link(first.token, store.issue('whatsapp:12345'));
  const saved = readFileSync(path, 'utf8');
  assert.throws(() => store.open(), { status: 503 });
  assert.equal(readFileSync(path, 'utf8'), saved);
  assert.equal(store.open(first.token), null);
  assert.equal(store.open(linked.token).id, 'whatsapp:12345');
  const restarted = createWebSessions({ path, maxSessions: 2 });
  assert.throws(() => restarted.open(), { status: 503 });
  assert.equal(restarted.open(linked.token).linked, true);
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
  const { base } = await setup(t, { trustProxy: '127.0.0.1' });
  const untrusted = await setup(t, { trustProxy: '192.0.2.1' });
  const request = (base, headers) => new Promise((resolve, reject) => {
    get(base + '/api/web/session', { headers }, (response) => { response.resume(); resolve(response); }).on('error', reject);
  });
  const insecure = await request(base, { host: 'tutor.example' });
  assert.equal(insecure.statusCode, 426);
  assert.equal(insecure.headers['set-cookie'], undefined);
  const forwarded = { host: 'tutor.example', 'x-forwarded-proto': 'https' };
  const ignored = await request(untrusted.base, forwarded);
  assert.equal(ignored.statusCode, 426);
  assert.equal(ignored.headers['set-cookie'], undefined);
  const secure = await request(base, forwarded);
  assert.equal(secure.statusCode, 200);
  assert.match(secure.headers['set-cookie'][0], /; Secure/);
  assert.match(secure.headers['set-cookie'][0], /; HttpOnly/);
});
