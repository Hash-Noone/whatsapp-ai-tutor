import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createProgress } from '../src/progress.js';

const script = readFileSync(new URL('../public/website.js', import.meta.url), 'utf8');
const base = { profile: createProgress().snapshot('web:test'), score: { completed: 0 } };
const quiz = (topic = 'chatbots', at = 0) => ({ topic, at, total: 3, question: 'Question?', options: ['One', 'Two', 'Three', 'Four'] });

async function openTab(data, storage = new Map()) {
  const nodes = new Map();
  const scrolls = [];
  const requests = [];
  const messages = [];
  const node = () => ({
    handlers: {},
    addEventListener(name, handler) { this.handlers[name] = handler; },
    append() {}, remove() {}, after() {},
    getBoundingClientRect() { return { top: this.top ?? 0 }; },
  });
  const locate = (selector) => {
    if (!nodes.has(selector)) nodes.set(selector, { ...node(), nextElementSibling: node(),
      scrollIntoView() { scrolls.push(selector); },
    });
    return nodes.get(selector);
  };
  const log = locate('#messages');
  log.scrollTop = 0;
  log.scrollTo = ({ top }) => { log.scrollTop = top; };
  log.append = (bubble) => {
    bubble.top = (messages.length + 1) * 100 - log.scrollTop;
    messages.push(bubble);
  };
  const tab = await runInNewContext('(async () => {' + script + '\nreturn { send, refresh }; })()', {
    document: {
      querySelector: locate, querySelectorAll: () => [],
      createElement: node, createTextNode: (text) => text, addEventListener() {},
    },
    window: { scrollTo() {} }, matchMedia: () => ({ matches: true }),
    sessionStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) },
    AbortSignal,
    async fetch(_url, { body }) {
      if (body) requests.push(JSON.parse(body));
      return { ok: true, json: async () => ({ ...base, ...data.current }) };
    },
  });
  return { ...tab, locate, scrolls, requests, messages };
}

test('on a stacked layout typing an answer reveals the next quiz choices', async () => {
  const data = { current: { quiz: quiz() } };
  const tab = await openTab(data);
  data.current = { quiz: quiz('chatbots', 1), replies: ['✓ Correct!', 'Next question'] };
  await tab.send('B');
  assert.equal(tab.scrolls.at(-1), '#active-activity');
});

test('on quiz completion the conversation reveals the separate score reply rather than the feedback', async () => {
  const data = { current: { quiz: quiz('chatbots', 2) } };
  const tab = await openTab(data);
  data.current = { quiz: null, replies: ['✓ Correct!\nLong feedback', '*Quiz complete: 3/3*'] };
  await tab.send('D');
  assert.equal(tab.scrolls.at(-1), '#messages');
  assert.equal(tab.locate('#messages').scrollTop, tab.messages.at(-1).top + tab.messages[1].top);
});

test('a studio topic draft survives a page reload and clears after starting the selected quiz', async () => {
  const storage = new Map();
  const data = { current: { quiz: quiz() } };
  const tab = await openTab(data, storage);
  const picker = tab.locate('#studio-topic');
  assert.equal(picker.value, 'chatbots');
  picker.value = 'prompting';
  picker.handlers.change({ target: picker });
  const reloaded = await openTab(data, storage);
  assert.equal(reloaded.locate('#studio-topic').value, 'prompting');
  data.current = { quiz: quiz('prompting'), replies: ['First question'] };
  reloaded.locate('#studio-quiz').handlers.click();
  assert.equal(reloaded.requests.at(-1).message, 'quiz prompting');
  await new Promise(setImmediate);
  assert.equal((await openTab({ current: { quiz: quiz() } }, storage)).locate('#studio-topic').value, 'chatbots');
});
