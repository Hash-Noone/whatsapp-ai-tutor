import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../public/simulator.js', import.meta.url), 'utf8');

function openTab(storage, sharedStorage) {
  const messages = [];
  const requests = [];
  const node = () => ({ append() {}, remove() {}, addEventListener() {} });
  const document = {
    querySelector: (selector) => selector === '#messages' ? { append: (element) => messages.push(element) } : node(),
    querySelectorAll: () => [],
    createElement: node,
    createTextNode: (text) => text,
  };
  const send = runInNewContext(script + '\nreply', {
    document, sessionStorage: storage, localStorage: sharedStorage,
    async fetch(_url, options) {
      const request = JSON.parse(options.body);
      requests.push(request);
      return { ok: true, json: async () => ({ sessionId: request.sessionId ?? randomUUID(), replies: ['Reply'] }) };
    },
  });
  return { send, messages, requests };
}

test('independently opened simulator tabs keep separate sessions and reload retains the tab session', async () => {
  const storage = () => {
    const values = new Map();
    return { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) };
  };
  const shared = storage();
  const firstStorage = storage();
  const first = openTab(firstStorage, shared);
  await first.send('quiz agents');
  await first.send('A');
  const sessionId = first.requests[1].sessionId;
  assert.ok(sessionId);
  const second = openTab(storage(), shared);
  await second.send('quiz chatbots');
  assert.equal(second.requests[0].sessionId, undefined);
  const reloaded = openTab(firstStorage, shared);
  await reloaded.send('score');
  assert.equal(reloaded.requests[0].sessionId, sessionId);
});

test('simulator displays replies and keeps its session in memory when storage is blocked', async () => {
  const blocked = {
    getItem() { throw new Error('blocked read'); },
    setItem() { throw new Error('blocked write'); },
  };
  const tab = openTab(blocked, blocked);
  await tab.send('quiz agents');
  assert(!tab.messages.some(({ className }) => className === 'bubble error'));
  await tab.send('A');
  assert.ok(tab.requests[1].sessionId);
});

test('simulator surfaces rate-limit and disabled error messages from the server', async () => {
  const messages = [];
  const node = () => ({ append() {}, remove() {}, addEventListener() {} });
  const document = {
    querySelector: (selector) => selector === '#messages' ? { append: (element) => messages.push(element) } : node(),
    querySelectorAll: () => [],
    createElement: node,
    createTextNode: (text) => text,
  };
  const send = runInNewContext(script + '\nreply', {
    document,
    sessionStorage: { getItem() {}, setItem() {} },
    localStorage: { getItem() {}, setItem() {} },
    async fetch() {
      return { status: 429, ok: false, json: async () => ({ error: 'Too many simulator requests. Please wait a moment and try again.' }) };
    },
  });
  await send('menu');
  const errorBubble = messages.find(({ className }) => className === 'bubble error');
  assert.equal(errorBubble?.textContent, 'Too many simulator requests. Please wait a moment and try again.');
});
