import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProgress, levels } from '../src/progress.js';
import { createTutor } from '../src/tutor.js';

test('the fifteen named levels are in order with strictly increasing XP gaps', () => {
  assert.deepEqual(levels.map(({ name }) => name), [
    'Novice', 'Amateur', 'Senior', 'Enthusiast', 'Professional', 'Expert', 'Leader', 'Veteran', 'Master',
    'Ultimate', 'Sapphire', 'Emerald', 'Ruby', 'Diamond', 'Black Diamond',
  ]);
  assert.equal(levels[0].xp, 0);
  for (let index = 2; index < levels.length; index++) {
    assert(levels[index].xp - levels[index - 1].xp > levels[index - 1].xp - levels[index - 2].xp);
  }
});

test('zero-XP profiles are not written to the progression file', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-tutor-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'progress.json');
  const progress = createProgress({ path });
  progress.record('simulator:menu-only');
  assert(!existsSync(path));
  progress.record('simulator:learner', ['question']);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(path, 'utf8'))), ['simulator:learner']);
});

test('a failed final quiz XP save can be retried without skipping or double-counting', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-tutor-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'progress.json');
  const progress = createProgress({ path, now: () => new Date('2025-01-07T12:00:00Z') });
  const sources = ['Retrieval', 'Generation', 'Evaluation'].map((title) => ({
    title, text: title + ' helps language models work with evidence from a trusted corpus.',
    repo: 'test/source', url: 'https://github.com/test/source',
  }));
  const { reply } = createTutor({ progress, retrieve: async () => sources });
  await reply('student', 'quiz rag');
  await reply('student', 'B');
  await reply('student', 'C');
  mkdirSync(path + '.tmp');
  await assert.rejects(reply('student', 'D'), { code: 'EISDIR' });
  assert.match((await reply('student', 'profile'))[0], /10 total XP/);
  rmSync(path + '.tmp', { recursive: true });
  assert.match((await reply('student', 'D'))[1], /Quiz complete: 3\/3/);
  assert.match((await reply('student', 'profile'))[0], /60 total XP/);
});

test('daily tasks rotate at Lagos midnight and streaks persist, continue once, and break after a missed day', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-tutor-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'progress.json');
  let current = new Date('2025-01-06T22:59:00Z');
  const options = { path, now: () => current };
  const user = 'whatsapp:123456789';
  let progress = createProgress(options);
  progress.record(user);
  assert.match(progress.daily(user), /Ask 1 question \(0\/1\)/);
  assert.match(progress.record(user, ['question']), /Daily task complete: Ask 1 question/);
  assert.equal(progress.record(user, ['question']), '*+3 XP*');
  progress = createProgress(options);
  assert.match(progress.profile(user), /16 total XP/);
  assert.match(progress.daily(user), /✓ Ask 1 question/);
  assert.match(progress.daily(user), /Answer 3 quiz questions/);

  current = new Date('2025-01-06T23:00:00Z');
  assert.match(progress.record(user), /2-day streak \+5 XP/);
  assert.equal(progress.record(user), '');
  assert.doesNotMatch(progress.daily(user), /✓/);
  assert.match(progress.daily(user), /Ask 1 question \(0\/1\)/);
  assert.doesNotMatch(progress.daily(user), /Answer 3 quiz questions/);

  current = new Date('2025-01-08T23:00:00Z');
  assert.equal(progress.record(user), '');
  assert.match(progress.profile(user), /Daily streak: 1 day/);
  progress.reset(user);
  progress = createProgress(options);
  progress.record(user);
  assert.match(progress.profile(user), /0 total XP/);
});

test('test-only learners level up with quiz XP; questions and lesson completion award XP separately', async () => {
  const progress = createProgress({ now: () => new Date('2025-01-07T12:00:00Z') });
  const sources = [{
    title: 'RAG', text: 'Retrieval finds evidence before generation.', repo: 'test/source', url: 'https://github.com/test/source',
  }];
  const ai = {
    async generate(prompt) {
      if (!prompt.includes('multiple-choice')) return { text: 'RAG retrieves evidence [1].' };
      return { questions: ['First', 'Second', 'Third'].map((question) => ({
        question, options: ['Retrieval', 'Training', 'Monitoring', 'Evaluation'],
        answer: 0, explanation: 'The source describes retrieval.', source: 1,
      })) };
    },
  };
  const { reply } = createTutor({ retrieve: async () => sources, ai, progress });
  const tester = 'simulator:tester';
  assert.match((await reply(tester, 'quiz rag'))[0], /Question 1\/3/);
  assert.match((await reply(tester, 'B'))[0], /\+2 XP/);
  assert.match((await reply(tester, 'A'))[0], /\+5 XP/);
  assert.match((await reply(tester, 'A'))[0], /Daily task complete: Finish 1 quiz/);
  await reply(tester, 'quiz rag');
  await reply(tester, 'A');
  await reply(tester, 'A');
  const [feedback, complete] = await reply(tester, 'A');
  assert.match(feedback, /Daily task complete: Score 3\/3/);
  assert.match(complete, /Quiz complete: 3\/3/);
  assert.match((await reply(tester, 'level'))[0], /Amateur/);

  assert.match((await reply('learner', 'How does RAG work?'))[0], /Daily task complete: Ask 1 question/);
  assert.match((await reply('learner', 'Why does RAG retrieve evidence?'))[0], /\+3 XP/);
  assert.doesNotMatch((await reply('learner', 'learn rag'))[0], / XP/);
  assert.match((await reply('learner', 'ready'))[0], /\+12 XP/);
  assert.match((await reply('learner', 'level'))[0], /28 total XP/);
  assert.match((await reply('learner', 'profile'))[0], /Novice/);
  assert.match((await reply('learner', 'daily'))[0], /✓ Ask 1 question/);
});

const offlineSources = ['Retrieval', 'Generation', 'Evaluation'].map((title) => ({
  title, text: title + ' helps language models work with evidence from a trusted corpus.',
  repo: 'test/source', url: 'https://github.com/test/source',
}));
const learner = (options, id = 'simulator:learner') => {
  const progress = createProgress(options);
  const { reply } = createTutor({ progress, retrieve: async () => offlineSources });
  return (message) => reply(id, message);
};

test('a quiz-only learner earns every rank through Black Diamond', async () => {
  const send = learner({ now: () => new Date('2025-01-07T12:00:00Z') });
  assert.match((await send('profile'))[0], /Level 1\/15 · Novice\n0 total XP\n50 XP to Amateur/);
  const promotions = [];
  for (let quiz = 0; quiz < 209; quiz++) {
    assert.match((await send('quiz rag'))[0], /Question 1\/3/);
    for (const answer of ['B', 'C', 'D']) {
      const [feedback, next] = await send(answer);
      assert.match(feedback, /✓ Correct!/);
      const promotion = feedback.match(/Level up: (.+)!/);
      if (promotion) promotions.push(promotion[1]);
      if (answer === 'D') assert.match(next, /Quiz complete: 3\/3/);
    }
  }
  assert.deepEqual(promotions, levels.slice(1).map(({ name }) => name));
  assert.match((await send('level'))[0], /Level 15\/15 · Black Diamond\n5260 total XP\nTop level reached/);
});

test('all three daily tasks can be completed once in each of the five rotations', async () => {
  const labels = ['Ask 1 question', 'Finish 1 quiz', 'Score 3/3 on a quiz', 'Finish 1 lesson', 'Answer 3 quiz questions'];
  for (let offset = 0; offset < labels.length; offset++) {
    const send = learner({ now: () => new Date(Date.UTC(2025, 0, 7 + offset, 12)) });
    const expected = [0, 1, 2].map((i) => labels[(offset + i) % labels.length]);
    assert.deepEqual((await send('daily'))[0].split('\n').slice(1, 4).map((line) => line.split(' (')[0]),
      expected.map((label) => '• ' + label));
    for (let attempt = 0; attempt < 2; attempt++) {
      const rewards = [];
      for (const message of ['How does retrieval work?', 'learn rag', 'ready', 'B', 'C', 'D']) {
        const [reply] = await send(message);
        const tasks = [...reply.matchAll(/Daily task complete: (.+) \+\d+ XP/g)];
        rewards.push(...tasks.map((match) => match[1]));
      }
      assert.deepEqual(rewards.sort(), attempt === 0 ? [...expected].sort() : []);
      assert.deepEqual((await send('daily'))[0].split('\n').slice(1, 4).map((line) => line.split(' (')[0]),
        expected.map((label) => '✓ ' + label));
    }
  }
});

test('a restart preserves daily rewards and streaks across a local DST weekend and a missed day', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-tutor-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let current = new Date('2025-03-09T04:59:00Z'); // Saturday 23:59 in New York
  const options = { path: join(dir, 'progress.json'), timeZone: 'America/New_York', now: () => current };
  let send = learner(options);
  await send('How does retrieval work?');
  const xp = Number((await send('profile'))[0].match(/(\d+) total XP/)[1]);

  current = new Date('2025-03-09T05:00:00Z'); // Sunday 00:00, before the DST shift
  send = learner(options);
  assert.match((await send('daily'))[0], /2-day streak \+5 XP/);
  assert.doesNotMatch((await send('daily'))[0], /✓|streak/);
  assert.match((await send('profile'))[0], new RegExp((xp + 5) + ' total XP\\n[^\\n]+\\nDaily streak: 2 days'));

  current = new Date('2025-03-10T04:00:00Z'); // Monday 00:00, 23 hours later
  send = learner(options);
  assert.match((await send('profile'))[0], /3-day streak \+5 XP/);

  current = new Date('2025-03-12T04:00:00Z'); // Skip Tuesday
  send = learner(options);
  const expected = new RegExp((xp + 10) + ' total XP\\n[^\\n]+\\nDaily streak: 1 day$');
  assert.match((await send('profile'))[0], expected);
  assert.match((await learner(options)('profile'))[0], expected);
});

test('a failed lesson reward save can be retried without losing or duplicating XP', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-tutor-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'progress.json');
  const options = { path, now: () => new Date('2025-01-08T12:00:00Z') };
  const send = learner(options);
  await send('learn rag');
  mkdirSync(path + '.tmp');
  await assert.rejects(send('ready'), { code: 'EISDIR' });
  rmSync(path + '.tmp', { recursive: true });
  const [ready] = await send('ready');
  assert.match(ready, /Question 1\/3/);
  assert.match(ready, /Daily task complete: Finish 1 lesson \+15 XP/);
  assert.doesNotMatch((await send('ready'))[0], / XP/);
  assert.match((await learner(options)('profile'))[0], /27 total XP/);
});

test('a failed reset keeps active quiz and XP; retry clears only the requested profile', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-tutor-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'progress.json');
  let current = new Date('2025-01-07T12:00:00Z');
  const options = { path, now: () => current };
  const { reply } = createTutor({ progress: createProgress(options), retrieve: async () => offlineSources });
  await reply('other', 'How does retrieval work?');
  const student = (message) => reply('simulator:learner', message);
  await student('quiz rag');
  await student('B');
  mkdirSync(path + '.tmp');
  await assert.rejects(student('reset'), { code: 'EISDIR' });
  rmSync(path + '.tmp', { recursive: true });
  assert.match((await student('profile'))[0], /5 total XP/);
  assert.match((await student('score'))[0], /1\/1 answers correct/);
  assert.match((await student('C'))[1], /Question 3\/3/);
  current = new Date('2025-01-08T12:00:00Z');
  assert.equal((await student(' RESET '))[0], 'Progress cleared.');
  assert.match((await student('D'))[0], /No active question/);
  assert.match((await learner(options)('profile'))[0], /0 total XP\n50 XP to Amateur\nDaily streak: 1 day/);
  assert.match((await learner(options, 'other')('profile'))[0], /18 total XP/);
});

test('a missing store starts empty, but corrupt contents are rejected without replacing the file', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-tutor-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'progress.json');
  const progress = createProgress({ path });
  progress.record('learner');
  assert.match(progress.profile('learner'), /Novice\n0 total XP/);
  for (const data of ['{"private-id":', 'null', '[]', '{"learner":{"xp":1e80,"streak":"2","day":20000,"counts":{}}}']) {
    writeFileSync(path, data);
    assert.throws(() => createProgress({ path }), { message: 'Invalid progress store. Restore it from a valid backup before restarting.' });
    assert.equal(readFileSync(path, 'utf8'), data);
  }
});
