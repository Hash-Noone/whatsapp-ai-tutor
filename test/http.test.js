import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { parseBool, parsePositiveInt, parseTrustProxy } from '../src/rate-limit.js';
import { whatsappLimit } from '../src/whatsapp.js';

function signBody(body, secret) {
  return 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
}

function webhookPayload(phoneId, messages) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: phoneId }, messages } }] }],
  });
}

async function startServer(t, options) {
  const server = createApp(options).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return 'http://127.0.0.1:' + server.address().port;
}

test('webhook verifies Meta subscription and routes only authentic unique inbound text', async (t) => {
  const config = { verifyToken: 'verify', secret: 'secret', token: 'token', phoneId: '1234' };
  const seen = [];
  const sent = [];
  let resolve;
  const delivered = new Promise((done) => { resolve = done; });
  const tutor = { async reply(id, message) { seen.push({ id, message }); return ['A sourced reply']; } };
  const fetcher = async (url, options) => {
    sent.push({ url, body: JSON.parse(options.body) });
    resolve();
    return new Response(null, { status: 200 });
  };
  const server = createApp({ tutor, whatsapp: config, fetcher }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const verify = (token) => fetch(base + '/webhook?hub.mode=subscribe&hub.verify_token=' + token + '&hub.challenge=246');
  assert.equal(await (await verify('verify')).text(), '246');
  assert.equal((await verify('bad')).status, 403);

  const payload = (phoneId) => JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{
    field: 'messages', value: { metadata: { phone_number_id: phoneId }, messages: [
      { from: '123456789', id: 'test-id', type: 'text', text: { body: 'learn rag' } },
    ] },
  }] }] });
  const sign = (body) => 'sha256=' + createHmac('sha256', config.secret).update(body).digest('hex');
  const body = payload(config.phoneId);
  const signature = sign(body);
  const post = (body, header) => fetch(base + '/webhook', {
    method: 'POST', body, headers: { 'content-type': 'application/json', 'x-hub-signature-256': header },
  });
  assert.equal((await post(body + ' ', signature)).status, 403);
  assert.equal((await post(body, 'bad')).status, 403);
  for (const other of [payload('9999'), payload(undefined)]) {
    assert.equal((await post(other, sign(other))).status, 200);
  }
  assert.equal(seen.length, 0);
  assert.equal((await post(body, signature)).status, 200);
  await delivered;
  assert.equal((await post(body, signature)).status, 200);
  assert.deepEqual(seen, [{ id: 'whatsapp:123456789', message: 'learn rag' }]);
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /\/1234\/messages$/);
  assert.equal(sent[0].body.text.body, 'A sourced reply');
});

test('simulator serves manifest and reuses a validated session ID', async (t) => {
  const server = createApp({ tutor: { async reply(id) { return [id]; } } }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  assert.match(await (await fetch(base)).text(), /manifest\.webmanifest" crossorigin="use-credentials"/);
  assert.equal((await (await fetch(base + '/manifest.webmanifest')).json()).name, 'AI Tutor');
  const post = (sessionId) => fetch(base + '/api/simulate', {
    method: 'POST', body: JSON.stringify({ sessionId, message: 'menu' }),
    headers: { 'content-type': 'application/json' },
  });
  const first = await (await post()).json();
  assert.deepEqual(first.replies, ['simulator:' + first.sessionId]);
  assert.deepEqual(await (await post(first.sessionId)).json(), first);
  assert.equal((await post('invalid')).status, 400);
});

test('signed inbound text returns 503 when the WhatsApp phone ID is missing', async (t) => {
  const secret = 'verify-signature';
  const tutor = { async reply() { assert.fail('unconfigured webhook must not dispatch'); } };
  const server = createApp({ tutor, whatsapp: { secret, token: 'token' } }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/webhook';
  const send = async (value) => {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value }] }] });
    return fetch(url, { method: 'POST', body, headers: {
      'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(body).digest('hex'),
    } });
  };
  const metadata = { phone_number_id: '1234' };
  assert.equal((await send({ metadata, messages: [
    { from: '123456789', id: 'test-id', type: 'text', text: { body: 'menu' } },
  ] })).status, 503);
  assert.equal((await send({ metadata, statuses: [{ id: 'test-id' }] })).status, 200);
});

test('webhook enforces GET verification and POST HMAC-SHA256 signature edge cases', async (t) => {
  const config = { verifyToken: 'verify', secret: 'top-secret', token: 'token', phoneId: '1234' };
  const tutor = { async reply() { return ['ok']; } };
  const fetcher = async () => new Response(null, { status: 200 });
  const base = await startServer(t, { tutor, whatsapp: config, fetcher });

  assert.equal((await fetch(base + '/webhook?hub.mode=unsubscribe&hub.verify_token=verify&hub.challenge=1')).status, 403);
  assert.equal((await fetch(base + '/webhook?hub.mode=subscribe&hub.verify_token=verify')).status, 403);
  assert.equal((await fetch(base + '/webhook?hub.mode=subscribe&hub.verify_token=verify&hub.challenge=a&hub.challenge=b')).status, 403);

  const body = webhookPayload(config.phoneId, []);
  const sig = signBody(body, config.secret);
  const post = (raw, headers) => fetch(base + '/webhook', { method: 'POST', body: raw, headers });

  assert.equal((await post(body, { 'content-type': 'application/json' })).status, 403);
  assert.equal((await post(body, { 'content-type': 'application/json', 'x-hub-signature-256': 'sha1=' + sig.slice(7) })).status, 403);
  assert.equal((await post(body, { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + 'a'.repeat(63) })).status, 403);
  assert.equal((await post(body, { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + 'z'.repeat(64) })).status, 403);
  assert.equal((await post(body, { 'content-type': 'text/plain', 'x-hub-signature-256': sig })).status, 403);
  assert.equal((await post(body, { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + sig.slice(7).toUpperCase() })).status, 200);
  assert.equal((await post(body, { 'content-type': 'application/json; charset=utf-8', 'x-hub-signature-256': sig })).status, 200);

  const unconfigured = await startServer(t, { tutor, whatsapp: {}, fetcher });
  assert.equal((await fetch(unconfigured + '/webhook?hub.mode=subscribe&hub.verify_token=&hub.challenge=1')).status, 403);
  assert.equal((await fetch(unconfigured + '/webhook', {
    method: 'POST', body, headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
  })).status, 403);
});

test('webhook and simulator split replies longer than 4096 characters without breaking surrogate pairs', async (t) => {
  const config = { verifyToken: 'v', secret: 'secret', token: 'token', phoneId: '1234' };
  const longReply = 'x'.repeat(whatsappLimit - 1) + '🚀' + ' word'.repeat(1200);
  const secondReply = 'Follow-up summary';
  const sent = [];
  let resolveAll;
  const allSent = new Promise((done) => { resolveAll = done; });
  const tutor = { async reply() { return [longReply, secondReply]; } };
  const fetcher = async (_url, options) => {
    const parsed = JSON.parse(options.body);
    sent.push(parsed.text.body);
    if (parsed.text.body === secondReply) resolveAll();
    return new Response(null, { status: 200 });
  };
  const base = await startServer(t, { tutor, whatsapp: config, fetcher });

  const body = webhookPayload(config.phoneId, [
    { from: '123456789', id: 'msg-split', type: 'text', text: { body: 'learn rag' } },
  ]);
  const res = await fetch(base + '/webhook', {
    method: 'POST', body, headers: { 'content-type': 'application/json', 'x-hub-signature-256': signBody(body, config.secret) },
  });
  assert.equal(res.status, 200);
  await allSent;

  assert(sent.length >= 4);
  assert(sent.every((part) => part.length <= whatsappLimit && !/[\uD800-\uDBFF]$/.test(part)));
  assert.equal(sent.slice(0, -1).join(''), longReply);
  assert.equal(sent.at(-1), secondReply);

  const simRes = await fetch(base + '/api/simulate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'learn rag' }),
  });
  assert.equal(simRes.status, 200);
  const simBody = await simRes.json();
  assert(simBody.replies.length >= 4);
  assert(simBody.replies.every((part) => part.length <= whatsappLimit && !/[\uD800-\uDBFF]$/.test(part)));
  assert.equal(simBody.replies.slice(0, -1).join(''), longReply);
  assert.equal(simBody.replies.at(-1), secondReply);
});

test('webhook and simulator reject malformed payloads and ignore unsupported WhatsApp events', async (t) => {
  const config = { verifyToken: 'v', secret: 'secret', token: 'token', phoneId: '1234' };
  let calls = 0;
  const tutor = { async reply() { calls += 1; return ['ok']; } };
  const fetcher = async () => new Response(null, { status: 200 });
  const base = await startServer(t, { tutor, whatsapp: config, fetcher });

  const postWebhook = (raw) => fetch(base + '/webhook', {
    method: 'POST',
    body: raw,
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signBody(raw, config.secret) },
  });

  const malformed = [
    '{not-json',
    'null',
    '[]',
    '"hello"',
    '42',
    JSON.stringify({ object: 'whatsapp_business_account', entry: 'bad' }),
    JSON.stringify({ object: 'whatsapp_business_account', entry: [null] }),
    JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: 'bad' }] }),
    JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [null] }] }),
    JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1234' }, messages: 'bad' } }] }] }),
    JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1234' }, messages: [null] } }] }] }),
  ];
  for (const raw of malformed) {
    assert.equal((await postWebhook(raw)).status, 400, 'expected 400 for ' + raw);
  }

  const oversizedWebhook = JSON.stringify({ object: 'whatsapp_business_account', pad: 'a'.repeat(270_000) });
  assert.equal((await postWebhook(oversizedWebhook)).status, 413);

  const ignored = [
    JSON.stringify({ object: 'page', entry: [] }),
    webhookPayload(config.phoneId, [
      { from: '123456789', id: 'm1', type: 'image', image: { id: 'img1' } },
      { from: '123456789', id: 'm2', type: 'text', text: { body: '   ' } },
      { from: 'not-a-phone', id: 'm3', type: 'text', text: { body: 'hi' } },
      { from: '123', id: 'm4', type: 'text', text: { body: 'hi' } },
      { from: '123456789', id: { nested: 1 }, type: 'text', text: { body: 'hi' } },
      { from: '123456789', id: 12345, type: 'text', text: { body: 'hi' } },
    ]),
  ];
  for (const raw of ignored) {
    assert.equal((await postWebhook(raw)).status, 200);
  }
  assert.equal(calls, 0);

  const postSim = (raw, contentType = 'application/json') => fetch(base + '/api/simulate', {
    method: 'POST',
    body: raw,
    headers: contentType ? { 'content-type': contentType } : {},
  });
  assert.equal((await postSim('{bad-json')).status, 400);
  assert.equal((await postSim(JSON.stringify({}))).status, 400);
  assert.equal((await postSim(JSON.stringify({ message: '   ' }))).status, 400);
  assert.equal((await postSim(JSON.stringify({ message: 123 }))).status, 400);
  assert.equal((await postSim(JSON.stringify({ message: 'a'.repeat(4097) }))).status, 400);
  assert.equal((await postSim(JSON.stringify({ sessionId: 123, message: 'menu' }))).status, 400);
  assert.equal((await postSim(JSON.stringify({ message: 'menu' }), null)).status, 400);
  assert.equal((await postSim(JSON.stringify({ message: 'menu', extra: 'a'.repeat(20_000) }))).status, 413);
  assert.equal(calls, 0);
});

test('webhook deduplicates concurrent and batch retries, returns 503 without token, and recovers after failures', async (t) => {
  const config = { verifyToken: 'v', secret: 'secret', token: 'token', phoneId: '1234' };
  let releaseFirst;
  const firstPending = new Promise((done) => { releaseFirst = done; });
  const received = [];
  const sent = [];
  let resolveThird;
  const thirdDone = new Promise((done) => { resolveThird = done; });
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  t.after(() => { console.error = originalError; });

  const tutor = {
    async reply(_id, message) {
      received.push(message);
      if (message === 'first') await firstPending;
      if (message === 'boom') throw new Error('tutor error');
      return ['reply:' + message];
    },
  };
  let sendAttempts = 0;
  const fetcher = async (_url, options) => {
    sendAttempts += 1;
    const text = JSON.parse(options.body).text.body;
    if (text === 'reply:first') return new Response(null, { status: 500 });
    sent.push(text);
    if (text === 'reply:third') resolveThird();
    return new Response(null, { status: 200 });
  };
  const base = await startServer(t, { tutor, whatsapp: config, fetcher });
  const post = (messages) => {
    const raw = webhookPayload(config.phoneId, messages);
    return fetch(base + '/webhook', {
      method: 'POST', body: raw,
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signBody(raw, config.secret) },
    });
  };

  // Duplicate in the same batch + concurrent retry while first message is still in-flight
  const msg1 = { from: '123456789', id: 'dup-1', type: 'text', text: { body: 'first' } };
  assert.equal((await post([msg1, msg1])).status, 200);
  assert.equal((await post([msg1])).status, 200);
  // Queue a tutor failure and a valid third message behind the failed Graph API delivery
  assert.equal((await post([{ from: '123456789', id: 'err-2', type: 'text', text: { body: 'boom' } }])).status, 200);
  assert.equal((await post([{ from: '123456789', id: 'ok-3', type: 'text', text: { body: 'third' } }])).status, 200);

  releaseFirst();
  await thirdDone;

  assert.deepEqual(received, ['first', 'boom', 'third']);
  assert.equal(sendAttempts, 2);
  assert.deepEqual(sent, ['reply:third']);
  assert.equal(errors.length, 2);

  // Missing token returns retryable 503 without dispatching
  const noTokenBase = await startServer(t, {
    tutor: { async reply() { assert.fail('must not dispatch without token'); } },
    whatsapp: { secret: config.secret, phoneId: config.phoneId },
  });
  const raw = webhookPayload(config.phoneId, [{ from: '123456789', id: 'retry-503', type: 'text', text: { body: 'hi' } }]);
  const noTokenRes = await fetch(noTokenBase + '/webhook', {
    method: 'POST', body: raw,
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signBody(raw, config.secret) },
  });
  assert.equal(noTokenRes.status, 503);
});

test('simulator enforces per-IP and global rate limits without blocking healthz or webhook', async (t) => {
  let now = 1_000_000;
  let tutorCalls = 0;
  const tutor = { async reply(_id, message) { tutorCalls += 1; return ['ok:' + message]; } };
  const whatsapp = { verifyToken: 'v', secret: 'secret', token: 'token', phoneId: '1234' };
  const base = await startServer(t, {
    tutor,
    whatsapp,
    trustProxy: 1,
    simulator: { rateLimit: { windowMs: 60_000, max: 2, globalMax: 3, now: () => now } },
    fetcher: async () => new Response(null, { status: 200 }),
  });

  const sim = (ip) => fetch(base + '/api/simulate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ message: 'menu' }),
  });

  const r1 = await sim('203.0.113.1');
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('ratelimit-limit'), '2');
  assert.equal(r1.headers.get('ratelimit-remaining'), '1');

  const r2 = await sim('203.0.113.1');
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get('ratelimit-remaining'), '0');

  // Third request from same IP hits per-IP limit and must NOT burn global quota or invoke tutor
  const r3 = await sim('203.0.113.1');
  assert.equal(r3.status, 429);
  assert.equal(r3.headers.get('retry-after'), '60');
  assert.equal(r3.headers.get('cache-control'), 'no-store');
  assert.match((await r3.json()).error, /Too many simulator requests/);
  assert.equal(tutorCalls, 2);

  // Another IP still gets 1 request before hitting globalMax = 3
  assert.equal((await sim('203.0.113.2')).status, 200);
  assert.equal((await sim('203.0.113.3')).status, 429);
  assert.equal(tutorCalls, 3);

  // Healthz and webhook remain unaffected when simulator is rate-limited
  assert.equal((await fetch(base + '/healthz')).status, 200);
  const whBody = webhookPayload(whatsapp.phoneId, []);
  assert.equal((await fetch(base + '/webhook', {
    method: 'POST', body: whBody,
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signBody(whBody, whatsapp.secret) },
  })).status, 200);

  // Advancing past windowMs resets both buckets
  now += 60_000;
  assert.equal((await sim('203.0.113.1')).status, 200);
  assert.equal(tutorCalls, 4);

  // Without trustProxy, spoofed X-Forwarded-For headers share the socket IP bucket
  const untrusted = await startServer(t, {
    tutor,
    simulator: { rateLimit: { windowMs: 60_000, max: 1, globalMax: 10, now: () => now } },
  });
  const postUntrusted = (ip) => fetch(untrusted + '/api/simulate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ message: 'menu' }),
  });
  assert.equal((await postUntrusted('198.51.100.1')).status, 200);
  assert.equal((await postUntrusted('198.51.100.2')).status, 429);

  // Rejected requests while global quota is full must not evict active per-IP buckets
  let t2 = 2_000_000;
  const bounded = await startServer(t, {
    tutor,
    trustProxy: 1,
    simulator: { rateLimit: { windowMs: 60_000, max: 1, globalMax: 2, maxKeys: 2, now: () => t2 } },
  });
  const postBounded = (ip) => fetch(bounded + '/api/simulate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ message: 'menu' }),
  });
  assert.equal((await postBounded('203.0.113.10')).status, 200);
  t2 += 30_000;
  const globalLast = await postBounded('203.0.113.11');
  assert.equal(globalLast.status, 200);
  assert.equal(globalLast.headers.get('ratelimit-remaining'), '0');
  // Global bucket resets in 30s, IP bucket resets in 60s -> constraining reset is 60s (tie at 0)
  assert.equal(globalLast.headers.get('ratelimit-reset'), '60');
  // Global quota is now full; rejected traffic from new IPs must not evict 203.0.113.11
  assert.equal((await postBounded('203.0.113.12')).status, 429);
  assert.equal((await postBounded('203.0.113.13')).status, 429);
  // Advance past global window (60s) while 203.0.113.11's per-IP window (90s) is still active
  t2 += 30_000;
  assert.equal((await postBounded('203.0.113.11')).status, 429);

  // When a request consumes the last global slot with IP quota still left, RateLimit-Reset reports the global reset
  let t3 = 3_000_000;
  const globalCapped = await startServer(t, {
    tutor,
    trustProxy: 1,
    simulator: { rateLimit: { windowMs: 60_000, max: 5, globalMax: 2, now: () => t3 } },
  });
  const postGlobal = (ip) => fetch(globalCapped + '/api/simulate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ message: 'menu' }),
  });
  assert.equal((await postGlobal('203.0.113.20')).status, 200);
  t3 += 45_000;
  const lastGlobalSlot = await postGlobal('203.0.113.21');
  assert.equal(lastGlobalSlot.status, 200);
  assert.equal(lastGlobalSlot.headers.get('ratelimit-remaining'), '0');
  assert.equal(lastGlobalSlot.headers.get('ratelimit-reset'), '15');
});

test('simulator can be disabled via config while keeping healthz and webhook active', async (t) => {
  const whatsapp = { verifyToken: 'v', secret: 'secret', token: 'token', phoneId: '1234' };
  const tutor = { async reply() { assert.fail('disabled simulator must not invoke tutor'); } };
  const base = await startServer(t, {
    tutor,
    whatsapp,
    simulator: { enabled: false },
    fetcher: async () => new Response(null, { status: 200 }),
  });

  const simRes = await fetch(base + '/api/simulate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'menu' }),
  });
  assert.equal(simRes.status, 404);
  assert.equal(simRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await simRes.json(), { error: 'Simulator is disabled.' });
  assert.equal((await fetch(base + '/')).status, 404);

  assert.equal((await fetch(base + '/healthz')).status, 200);
  assert.equal((await fetch(base + '/webhook?hub.mode=subscribe&hub.verify_token=v&hub.challenge=99')).status, 200);
});

test('env helpers parse booleans, positive integers, and trust proxy settings', () => {
  assert.equal(parseBool(undefined, true), true);
  assert.equal(parseBool('', true), true);
  assert.equal(parseBool('false', true), false);
  assert.equal(parseBool('0', true), false);
  assert.equal(parseBool('OFF', true), false);
  assert.equal(parseBool('true', false), true);
  assert.equal(parseBool('1', false), true);

  assert.equal(parsePositiveInt(undefined, 20), 20);
  assert.equal(parsePositiveInt('0', 20), 20);
  assert.equal(parsePositiveInt('-5', 20), 20);
  assert.equal(parsePositiveInt('abc', 20), 20);
  assert.equal(parsePositiveInt('50', 20), 50);

  assert.equal(parseTrustProxy(undefined), false);
  assert.equal(parseTrustProxy('false'), false);
  assert.equal(parseTrustProxy('true'), true);
  assert.equal(parseTrustProxy('1'), 1);
  assert.equal(parseTrustProxy('loopback'), 'loopback');
});
