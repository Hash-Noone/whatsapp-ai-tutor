import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../public/website.js', import.meta.url), 'utf8');

async function openWebsite(initial = {}, response = {}) {
  const nodes = new Map();
  const calls = [];
  let focused;
  let savedChat;
  function element(key) {
    return {
      key, dataset: {}, listeners: {}, children: [], value: '', scrollTop: 0, scrollHeight: 900,
      nextElementSibling: {}, classList: { toggle() {} },
      set innerHTML(value) { this.html = value; this.children = []; },
      get innerHTML() { return this.html; },
      querySelector(selector) { return this.children.find((child) => child.className?.split(' ').includes(selector.slice(1))); },
      addEventListener(event, callback) { this.listeners[event] = callback; },
      setAttribute() {}, removeAttribute() {}, replaceWith() {}, remove() {}, close() {},
      replaceChildren(...children) { this.children = children; },
      append(...children) { this.children.push(...children); },
      prepend(...children) { this.children.unshift(...children); },
      focus() { focused = this; },
      scrollIntoView(options) { calls.push({ target: this, ...options }); },
      scrollTo(options) { this.scrollTop = options.top; calls.push({ target: this, ...options }); },
      getBoundingClientRect() { return { top: key === '#messages' ? 100 : 600 - node('#messages').scrollTop }; },
    };
  }
  const node = (key) => {
    if (!nodes.has(key)) nodes.set(key, element(key));
    return nodes.get(key);
  };
  const base = {
    linked: false, lesson: null, quiz: null, score: { completed: 0 },
    profile: { xp: 0, streak: 0, rank: 'Novice', level: 1, levelXp: 0,
      nextLevelXp: 50, nextRank: 'Amateur', timeZone: 'Africa/Lagos', tasks: [],
      levels: [{ name: 'Novice', xp: 0 }] },
  };
  const document = {
    querySelector: node, querySelectorAll: () => [],
    createElement: (tag) => element(tag), createTextNode: (text) => text,
    addEventListener(event, callback) { this[event] = callback; },
  };
  const actions = await runInNewContext('(async () => {' + script + '\nreturn { send, view, showJourney }; })()', {
    document, window: { scrollTo: (options) => calls.push({ target: 'window', ...options }) },
    sessionStorage: { getItem: () => savedChat, setItem(_key, value) { savedChat = value; } }, AbortSignal,
    requestAnimationFrame: (callback) => callback(),
    fetch: async (_url, options) => ({ ok: true, json: async () => ({ ...base, ...(options.body ? response : initial) }) }),
  });
  return { ...actions, node, calls, focused: () => focused, document, saved: () => JSON.parse(savedChat || '[]'),
    click: (selector) => node(selector).listeners.click() };
}

test('journey shortcut focuses the level journey, while ordinary navigation starts at the heading', async () => {
  const page = await openWebsite();
  page.showJourney();
  assert.equal(page.focused(), page.node('.journey-section h2'));
  assert.equal(page.calls.at(-1).target, page.node('.journey-section h2'));
  page.view('overview');
  assert.equal(page.focused(), page.node('#overview-view h1'));
  assert.equal(page.calls.at(-1).top, 0);
  assert.equal(page.node('#path-view').hidden, true);
});

test('quiz resume and answering keep the active question focused without a trip through page top', async () => {
  const quiz = { topic: 'rag', at: 0, total: 3, question: 'What grounds an answer?', options: ['Context', 'Guessing'] };
  const page = await openWebsite({ quiz }, { quiz: { ...quiz, at: 1 }, replies: ['✓ Correct!\nContext\n\nExplanation', 'Next question'] });
  page.click('#continue-button');
  assert.equal(page.focused(), page.node('#active-activity'));
  page.calls.length = 0;
  await page.send('A');
  assert.equal(page.focused(), page.node('#active-activity'));
  assert(!page.calls.some(({ target }) => target === 'window'));
  assert(page.calls.every(({ behavior }) => behavior === 'instant'));
  const [feedback, review] = page.node('#active-activity').children;
  assert.equal(feedback.textContent, '✓ Correct!');
  review.listeners.click();
  assert.equal(page.focused().className, 'bubble ');
});

test('keyboard-started lessons expose their introduction and focus a readable reply', async () => {
  const page = await openWebsite({}, { lesson: { topic: 'rag', text: 'Introduction\nLong lesson' }, replies: ['Introduction\nLong lesson'] });
  await page.send('learn rag');
  assert.equal(page.focused().className, 'bubble ');
  assert(page.node('#messages').scrollTop < page.node('#messages').scrollHeight, 'lesson should not open at the conversation bottom');
  assert.equal(page.calls.at(-1).target, page.node('#messages'));
  assert.equal(page.calls.at(-1).block, 'start');
});

test('a follow-up question during a quiz focuses its answer instead of the unchanged quiz', async () => {
  const quiz = { topic: 'rag', at: 1, total: 3, question: 'What is retrieval?', options: ['Search', 'Guessing'] };
  const page = await openWebsite({ quiz }, { quiz, replies: ['RAG retrieves relevant context.'] });
  page.click('#continue-button');
  await page.send('What does RAG mean?');
  assert.equal(page.focused().className, 'bubble ');
  assert.equal(page.calls.at(-1).target, page.node('#messages'));
});

test('returning from a citation preserves feedback and its explanation link for the same question', async () => {
  const quiz = { topic: 'rag', at: 1, total: 3, question: 'What grounds an answer?', options: ['Context', 'Guessing'] };
  const page = await openWebsite({ quiz }, { quiz, replies: ['✓ Correct!\nFull cited explanation', 'Next question'] });
  await page.send('A');
  const [feedback, review] = page.node('#active-activity').children;
  await page.document.visibilitychange();
  // The visibility handler starts an asynchronous session refresh.
  await new Promise(setImmediate);
  assert.deepEqual(page.node('#active-activity').children, [feedback, review]);
  review.listeners.click();
  assert.equal(page.focused().className, 'bubble ');
});

test('resuming a lesson does not evict saved conversation entries at the history limit', async () => {
  const lesson = { topic: 'rag', text: 'Lesson introduction' };
  const page = await openWebsite({ lesson }, { lesson, replies: ['Answer'] });
  for (let i = 0; i < 20; i++) await page.send('Question ' + i);
  const before = page.saved();
  assert.equal(before.length, 40);
  for (let i = 0; i < 3; i++) {
    page.view('overview');
    page.click('#continue-button');
  }
  assert.deepEqual(page.saved(), before);
  assert.equal(page.focused().className, 'bubble ');
});

test('pairing replaces quiz feedback even when the linked quiz matches the browser quiz', async () => {
  const quiz = { topic: 'rag', at: 1, total: 3, question: 'What grounds an answer?', options: ['Context', 'Guessing'] };
  const page = await openWebsite({ quiz }, { linked: true, quiz, replies: ['✓ Correct!\nOld explanation', 'Next question'] });
  await page.send('A');
  assert(page.node('#active-activity').querySelector('.quiz-review'));
  const oldReply = page.node('#messages').children.at(-2);
  await page.node('#connect-form').listeners.submit({ preventDefault() {} });
  assert.equal(page.node('#active-activity').querySelector('.quiz-feedback'), undefined);
  assert.equal(page.node('#active-activity').querySelector('.quiz-review'), undefined);
  assert(!page.node('#messages').children.includes(oldReply));
  assert.equal(page.saved().length, 1);
  assert.match(page.saved()[0].text, /WhatsApp learning is connected/);
});
