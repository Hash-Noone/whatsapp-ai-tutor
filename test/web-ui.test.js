import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createProgress } from '../src/progress.js';

test('dashboard ignores malformed tab history, refreshes at the tutor day change, and clears history on reset', async () => {
  const script = readFileSync(new URL('../public/website.js', import.meta.url), 'utf8');
  let now = '2025-01-07T22:59:59Z';
  const progress = createProgress({ now: () => new Date(now) });
  const id = 'web:student';
  progress.record(id, ['question']);
  const nodes = new Map();
  function element(selector) {
    if (!nodes.has(selector)) nodes.set(selector, {
      children: [], dataset: {}, handlers: {}, classList: { toggle() {} },
      addEventListener(name, fn) { this.handlers[name] = fn; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      remove() {}, setAttribute() {}, removeAttribute() {},
    });
    return nodes.get(selector);
  }
  const messages = element('#messages');
  messages.firstElementChild = { className: 'welcome-message' };
  messages.append(messages.firstElementChild);
  element('#stat-streak').nextElementSibling = {};
  let storage = JSON.stringify([null, { text: 'An earlier question', kind: 'mine' }]);
  let rollover;
  let requests = 0;
  let fetched;
  const snapshot = () => ({ profile: progress.snapshot(id), score: { completed: 0 } });

  await runInNewContext('(async () => {' + script + '\n})()', {
    document: {
      querySelector: element,
      querySelectorAll: () => [],
      createElement: () => element(Symbol()),
      createTextNode: (text) => text,
      addEventListener() {},
    },
    sessionStorage: { getItem: () => storage, setItem: (_key, value) => { storage = value; } },
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } },
    window: { scrollTo() {} },
    AbortSignal,
    setInterval: (fn) => { rollover = fn; },
    fetch: async (path, options) => {
      requests++;
      if (path.endsWith('/message')) {
        assert.equal(JSON.parse(options.body).message, 'ReSeT');
        progress.reset(id);
      }
      fetched = Promise.resolve({ ok: true, json: async () => ({ ...snapshot(), replies: ['Progress cleared.'] }) });
      return fetched;
    },
  });
  assert.equal(element('#today-label').textContent, 'Tuesday, Jan 7');
  assert.match(element('#daily-tasks').innerHTML, /task-row done/);
  assert.equal(messages.children[1].children[1], 'An earlier question');
  rollover();
  assert.equal(requests, 1);
  now = '2025-01-07T23:00:00Z';
  rollover();
  await fetched;
  await new Promise(setImmediate);
  assert.equal(requests, 2);
  assert.equal(element('#today-label').textContent, 'Wednesday, Jan 8');
  assert.doesNotMatch(element('#daily-tasks').innerHTML, /task-row done/);
  assert.equal(element('#stat-xp').textContent, '13');
  assert.equal(element('#stat-streak').textContent, 1);

  element('#message').value = 'ReSeT';
  element('#composer').handlers.submit({ preventDefault() {} });
  await fetched;
  await new Promise(setImmediate);
  assert.equal(element('#stat-xp').textContent, '0');
  assert.equal(element('#stat-streak').textContent, 0);
  assert.equal(messages.children[0], messages.firstElementChild);
  assert.deepEqual(JSON.parse(storage), [{ text: 'Progress cleared.', kind: '' }]);
});
