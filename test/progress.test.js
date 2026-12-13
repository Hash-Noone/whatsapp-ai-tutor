import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

test('a failed lesson XP save leaves the active lesson eligible for credit on retry', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-tutor-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'progress.json');
  const progress = createProgress({ path, now: () => new Date('2025-01-07T12:00:00Z') });
  const sources = ['Retrieval', 'Generation', 'Evaluation'].map((title) => ({
    title, text: title + ' helps language models work with evidence from a trusted corpus.',
    repo: 'test/source', url: 'https://github.com/test/source',
  }));
  const { reply, state } = createTutor({ progress, retrieve: async () => sources });
  const id = 'whatsapp:12345';
  await reply(id, 'learn rag');
  mkdirSync(path + '.tmp');
  await assert.rejects(reply(id, 'ready'), { code: 'EISDIR' });
  assert.equal(state(id).lesson.topic, 'rag');
  assert.equal(state(id).profile.xp, 0);
  rmSync(path + '.tmp', { recursive: true });
  await reply(id, 'ready');
  assert.equal(state(id).quiz.at, 0);
  assert.ok(state(id).profile.xp >= 12);
  assert.equal(createProgress({ path }).snapshot(id).xp, state(id).profile.xp);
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
