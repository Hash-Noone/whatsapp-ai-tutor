import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { createApp } from '../src/app.js';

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
