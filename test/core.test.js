import test from 'node:test';
import assert from 'node:assert/strict';
import { lessonText, chunkLesson } from '../src/chunks.js';
import { courses } from '../src/courses.js';
import { createRetriever } from '../src/retrieval.js';
import { createProgress } from '../src/progress.js';
import { createTutor } from '../src/tutor.js';
import { splitMessage } from '../src/whatsapp.js';
import { correctLetter } from './helpers.js';

const sources = ['Retrieval', 'Generation', 'Evaluation'].map((title, i) => ({
  title, topic: 'rag', repo: 'owner/course', url: 'https://github.com/owner/course/blob/rev/' + i,
  text: title + ' lets a retrieval augmented language model consult an evidence corpus before producing an answer.',
}));

test('curation allowlists twelve courses, English paths and notebooks but not translations or licenses', () => {
  assert.equal(courses.length, 12);
  assert(courses[0][2].test('chapters/en/chapter1/2.mdx'));
  assert(!courses[0][2].test('chapters/es/chapter1/2.mdx'));
  assert(courses[6][2].test('prompt_engineering_interactive_tutorial/Anthropic 1P/10.2_Appendix_Tool Use.ipynb'));
  assert(courses.every(([, , include]) => !include.test('LICENSE.md')));
});

test('chatbot curation selects only the intended lessons and supports learn and quiz commands', async () => {
  const chatbotCourses = courses.filter(([, topic]) => topic === 'chatbots');
  assert.deepEqual(chatbotCourses.map(([repo]) => repo), ['langchain-ai/langchain-academy', 'gradio-app/gradio']);
  assert(chatbotCourses[0][2].test('module-2/chatbot-external-memory.ipynb'));
  assert(chatbotCourses[1][2].test('guides/05_chatbots/01_creating-a-chatbot-fast.md'));
  assert(!chatbotCourses[0][2].test('module-1/deployment.ipynb'));
  assert(!chatbotCourses[1][2].test('guides/05_chatbots/unrelated.md'));

  const { reply } = createTutor({ retrieve: async (query, topic) => {
    assert.equal(query, 'Chatbots');
    assert.equal(topic, 'chatbots');
    return sources.map((source) => ({ ...source, topic }));
  } });
  assert.match((await reply('learner', 'topics'))[0], /chatbots — Chatbots/);
  assert.match((await reply('learner', 'learn chatbots'))[0], /Mini lesson: Chatbots/);
  assert.match((await reply('learner', 'ready'))[0], /Chatbots · Question 1\/3/);
  assert.match((await reply('tester', 'quiz chatbots'))[0], /Chatbots · Question 1\/3/);
});

test('notebook Markdown and section titles survive chunking; output and images do not', () => {
  const raw = JSON.stringify({ cells: [
    { cell_type: 'code', source: ['never execute'], outputs: [{ text: 'skip me' }] },
    { cell_type: 'markdown', source: ['# Search\n', '![diagram](image.png)\n', 'Retrieval finds relevant records in an index. '.repeat(11)] },
  ] });
  const chunks = chunkLesson(lessonText('course.ipynb', raw), 'course', 120);
  assert(chunks.length > 2);
  assert(chunks.every(({ title, text }) => title === 'Search' && text.length <= 120 && !/diagram|execute|skip me/.test(text)));
  assert.equal(chunks.map(({ text }) => text).join(' ').match(/Retrieval/g).length, 11);
});

test('WhatsApp splitting preserves exact content, maximum length, and surrogate pairs', () => {
  const message = 'a'.repeat(4095) + '🌱' + 'text\n'.repeat(1000);
  const parts = splitMessage(message);
  assert.equal(parts.join(''), message);
  assert(parts.length > 1);
  assert(parts.every((part) => part.length <= 4096 && !/[\uD800-\uDBFF]$/.test(part)));
});

test('MDX module imports are removed while fenced example imports are preserved', () => {
  const markdown = [
    'import Diagram from "./Diagram"',
    '~~~python',
    'import requests',
    'requests.get(url)',
    '~~~',
    'export const example = true',
  ].join('\n');
  assert.equal(lessonText('weather.mdx', markdown), [
    '~~~python', 'import requests', 'requests.get(url)', '~~~',
  ].join('\n'));
});

test('keyword retrieval ranks terms, filters topics, and returns no unrelated matches', async () => {
  const retrieve = createRetriever({ chunks: [
    ...sources, { ...sources[0], topic: 'agents', text: 'An agent planning and tool-use loop.' },
  ] });
  assert.equal((await retrieve('evaluation', 'rag'))[0].title, 'Evaluation');
  assert((await retrieve('evidence', 'rag')).every(({ topic }) => topic === 'rag'));
  assert.deepEqual(await retrieve('Croissant'), []);
  const oneFile = createRetriever({ chunks: sources.map((source) => ({ ...source, url: sources[0].url })) });
  assert.equal((await oneFile('evaluation', 'rag')).length, 3);
});

test('lesson starts a supported quiz, direct quiz skips lesson, correct option is graded and state is separate', async () => {
  const quizzes = [];
  const ai = { async generate(prompt, data) {
    if (prompt.includes('multiple-choice')) {
      quizzes.push(data.sources);
      return { questions: data.sources.map(({ title, id }) => ({
        question: 'Quiz concept: ' + title, options: ['One', 'Two', 'Three', 'Four'],
        answer: 1, explanation: 'The cited passage supports the second answer.', source: id,
      })) };
    }
    return { text: 'Retrieval uses a corpus. [1, 2]' };
  } };
  const retrieve = async () => sources;
  const { reply } = createTutor({ retrieve, ai });
  const qa = (await reply('student', 'What is RAG?'))[0];
  assert.match(qa, /Retrieval uses a corpus\. \[1, 2\]/);
  assert(qa.includes(sources[0].url));
  assert.match((await reply('student', 'learn rag'))[0], /Mini lesson.*[\s\S]*Reply \*ready\*/);
  assert.equal(quizzes.length, 0);
  assert.match((await reply('student', 'ready'))[0], /Question 1\/3/);
  assert.deepEqual(quizzes[0].map(({ text }) => text), sources.map(({ text }) => text));
  assert.match((await reply('another', 'quiz rag'))[0], /Question 1\/3/);
  const [feedback, next] = await reply('student', 'b');
  assert.match(feedback, /Correct/);
  assert(feedback.includes(sources[0].url));
  assert.match(next, /Question 2\/3/);
  assert.match((await reply('student', 'A'))[0], /answer is \*B\*/);
  assert.match((await reply('student', 'B'))[1], /Quiz complete: 2\/3/);
  assert.match((await reply('student', 'score'))[0], /2\/3 answers correct/);
  assert.match((await reply('another', 'score'))[0], /0\/0 answers correct/);
  await reply('student', 'reset');
  assert.match((await reply('student', 'score'))[0], /0 quizzes completed/);
});

test('offline tutor cites extracts and offers a first question without Gemini', async () => {
  const { reply } = createTutor({ retrieve: async () => sources });
  assert.match((await reply('student', 'What is RAG?'))[0], /From the curated courses/);
  assert.match((await reply('student', 'quiz rag'))[0], /Which term completes this course excerpt/);
});

test('an invalid short quiz reply repeats the active question without retrieval, XP, or grading', async () => {
  const lookups = [];
  const { reply } = createTutor({ retrieve: async (query) => {
    lookups.push(query);
    return sources;
  } });
  const [question] = await reply('student', 'quiz rag');
  for (const input of ['E', 'idk']) {
    assert.deepEqual(await reply('student', input), ['Please answer A, B, C or D', question]);
  }
  assert.equal(lookups.length, 1);
  assert.match((await reply('student', 'score'))[0], /0\/0 answers correct/);
  assert.match((await reply('student', 'level'))[0], /0 total XP/);
  assert.match((await reply('student', 'help'))[0], /AI Tutor/);
  assert.match((await reply('student', 'B'))[1], /Question 2\/3/);
  assert.equal((await reply('student', 'reset'))[0], 'Progress cleared.');
  assert.match((await reply('student', 'B'))[0], /No active question/);
});

test('offline lesson shows every excerpt used in its quiz and excludes additional retrieved passages', async () => {
  const passages = [...sources, { ...sources[0], text: 'Zebraindex grounds responses using material from a never-visible corpus.' }];
  const { reply } = createTutor({ retrieve: async () => passages });
  const [lesson] = await reply('student', 'learn rag');
  assert(lesson.includes(sources[2].text));
  assert(!lesson.includes('Zebraindex'));
  const [first] = await reply('student', 'ready');
  assert.match(first, /Question 1\/3/);
  const [, second] = await reply('student', correctLetter(first, sources));
  const [, third] = await reply('student', correctLetter(second, sources));
  assert.match(third, /Question 3\/3/);
  const [feedback, end] = await reply('student', correctLetter(third, sources));
  assert(feedback.includes(sources[2].url));
  assert.match(end, /Quiz complete: 3\/3/);
});

test('simulator session churn does not evict an active WhatsApp lesson', async () => {
  const { reply } = createTutor({ retrieve: async () => sources, maxSessions: 1 });
  await reply('whatsapp:123456789', 'learn rag');
  await reply('simulator:first', 'menu');
  await reply('simulator:second', 'menu');
  assert.match((await reply('whatsapp:123456789', 'ready'))[0], /Question 1\/3/);
});

test('offline quizzes skip HTML layout tables rather than grading CSS terms', async () => {
  const layout = { ...sources[0], text: '<table style="width:100%"><tr><td style="vertical-align:middle">Supplementary code for this course</td></tr></table>' };
  const { reply } = createTutor({ retrieve: async () => [layout, ...sources] });
  const [question] = await reply('student', 'quiz rag');
  assert.match(question, /Question 1\/3/);
  assert.doesNotMatch(question, /<table|vertical-align/);
  assert.match(question, /evidence corpus/);
  const [lesson] = await reply('student', 'learn rag');
  assert.doesNotMatch(lesson, /<table|vertical-align/);
  assert.match((await reply('student', 'ready'))[0], /Question 1\/3/);
});

test('common WhatsApp answer formats and option text are graded; non-answers are not', async () => {
  const ai = { async generate(prompt) {
    if (!prompt.includes('multiple-choice')) return { text: 'RAG retrieves evidence [1].' };
    return { questions: [1, 2, 3].map((id) => ({
      question: 'Concept ' + id, options: ['Training', 'Retrieval', 'Monitoring', 'Evaluation'],
      answer: 1, explanation: 'Retrieval comes first.', source: id,
    })) };
  } };
  const { reply } = createTutor({ retrieve: async () => sources, ai });
  for (const answers of [['b.', '(B)', 'answer b'], ['option B', 'b)', 'retrieval'], ["it's b", 'B!', 'my answer is b']]) {
    await reply('student', 'quiz rag');
    for (const answer of answers) assert.match((await reply('student', answer))[0], /Correct/, answer);
  }
  await reply('student', 'quiz rag');
  assert.match((await reply('student', 'c)'))[0], /you chose \*C\*\. The answer is \*B\*/);
  assert.match((await reply('student', 'score'))[0], /9\/10 answers correct[\s\S]*question 2\/3 \(0 correct so far\)/);
});

test('mid-quiz ready, questions, and topic switches keep the learner oriented', async () => {
  const lookups = [];
  const { reply } = createTutor({ retrieve: async (query) => {
    lookups.push(query);
    return sources;
  } });
  const [question] = await reply('student', 'quiz rag');
  for (const command of ['ready', 'quiz']) {
    assert.deepEqual(await reply('student', command), ['You’re in the middle of a quiz.', question]);
  }
  const [answer] = await reply('student', 'How does retrieval use an evidence corpus?');
  assert.match(answer, /From the curated courses[\s\S]*RAG & production LLM apps quiz at question 1\/3 is paused\. Reply A, B, C or D/);
  assert.match((await reply('student', correctLetter(question, sources)))[1], /Question 2\/3/);
  assert.match((await reply('student', 'quiz agents'))[0], /^You left your RAG & production LLM apps quiz at question 2\/3\.\n\n\*AI agents · Question 1\/3/);
  assert.match((await reply('student', 'learn chatbots'))[0], /^You left your AI agents quiz at question 1\/3\.\n\n\*Mini lesson: Chatbots/);
  assert.equal(lookups.length, 4);
});

test('a pending lesson asks for ready on letters and quiz <same topic> takes the lesson quiz', async () => {
  const progress = createProgress();
  const { reply } = createTutor({ retrieve: async () => sources, progress });
  await reply('student', 'learn rag');
  assert.deepEqual(await reply('student', 'B'), ['Reply *ready* to start the RAG & production LLM apps quiz first.']);
  const [question] = await reply('student', 'quiz rag');
  assert.match(question, /^\*RAG & production LLM apps · Question 1\/3[\s\S]*\+\d+ XP\*\nDaily task complete: Finish 1 lesson/);
  await reply('student', 'learn rag');
  assert.doesNotMatch((await reply('student', 'quiz agents'))[0], /You left|XP/);
});

test('offline quizzes vary answer positions and avoid giveaways, markup, and overlapping options', async () => {
  const passages = [
    'Welcome to the course. A <a href="https://example.com">retriever</a> fetches candidate passages, then a reranker scores each passage against the query&nbsp;before generation.',
    'Chunking splits long documents into overlapping windows so that embeddings capture local context. See https://example.com/chunking for details.',
    'Hybrid search combines keyword matching with vector similarity, and evaluation measures recall on a labelled benchmark of questions.',
    'Prompt templates such as <Instruction> <Context /> insert the retrieved context between instructions and the question so the generator grounds its answer.',
  ].map((text, i) => ({ ...sources[0], title: 'Part ' + i, url: sources[0].url + i, text }));
  const { reply } = createTutor({ retrieve: async () => passages });
  let question = (await reply('student', 'quiz rag'))[0];
  const positions = [];
  for (let at = 0; at < 3; at++) {
    const options = [...question.matchAll(/^[A-D]\. (.+)$/gm)].map(([, option]) => option);
    assert.match(question, /Which term completes this course excerpt/);
    assert.doesNotMatch(question, /<a|&nbsp;|https?:|____ to the course/);
    assert(options.every((option) => /^[a-z-]+$/.test(option)), options.join());
    const letter = correctLetter(question, passages);
    const answer = options['ABCD'.indexOf(letter)];
    assert(options.every((option) => option === answer || (!option.includes(answer) && !answer.includes(option))), options.join());
    positions.push(letter);
    const [feedback, next] = await reply('student', letter);
    assert.match(feedback, new RegExp('The passage reads: “[^”]*\\*' + answer + '\\*'));
    question = next;
  }
  assert.notDeepEqual(positions, ['B', 'C', 'D']);
  const [lesson] = await createTutor({ retrieve: async () => passages.slice(3) }).reply('student', 'learn rag');
  assert.match(lesson, /such as <Instruction> insert/);
  assert(new Set(positions).size > 1);
});

test('offline lessons drop JSX components split across chunks so the lesson quiz still starts', async () => {
  const fragment = { ...sources[0], title: 'Promo', text: 'href="https://academy.example/course"\n    level="Intermediate"\n    duration="5 hours"\n  />\n</CoursesSection>\n\n<CoursePromo\n  title="Explore All Courses"\n  icon={<CodeIcon />}\n/>' };
  const tail = { ...sources[1], text: sources[1].text + '\n\n<CoursesSection title="Related">\n  <CourseCard\n    tag="Course"\n    description="Learn more."' };
  const { reply } = createTutor({ retrieve: async () => [sources[0], fragment, tail, sources[2]] });
  const [lesson] = await reply('student', 'learn rag');
  assert.doesNotMatch(lesson, /href=|level=|\/>|<Course|Related/);
  assert(lesson.includes(sources[2].text));
  assert.match((await reply('student', 'ready'))[0], /Question 1\/3/);
});

test('a question about an option is answered instead of graded', async () => {
  const { reply } = createTutor({ retrieve: async () => sources });
  const [question] = await reply('student', 'quiz rag');
  const option = question.match(/^A\. (.+)$/m)[1];
  const [answer] = await reply('student', option + '?');
  assert.doesNotMatch(answer, /Correct|Not quite/);
  assert.match((await reply('student', 'score'))[0], /question 1\/3 \(0 correct/);
});

test('a lesson with too few usable extracts still leads into a quiz on the topic', async () => {
  const fragment = { ...sources[0], title: 'Promo', text: '<CourseCard title="More" href="https://example.com" />' };
  let calls = 0;
  const { reply } = createTutor({ retrieve: async () => (calls++ ? sources : [sources[0], fragment]) });
  await reply('student', 'learn rag');
  assert.match((await reply('student', 'ready'))[0], /Question 1\/3/);
});

test('offline quizzes keep a shared term for the extract that has no other candidate', async () => {
  const texts = [
    'Our sharedterm and the vectorstore pair well in the big new app we all use each day.',
    'We use a sharedterm in it as a key now and so on, by me, to go on and on for a bit.',
    'A reranker step can sort the hits so the top one is the best we can get for you.',
  ];
  const { reply } = createTutor({ retrieve: async () => texts.map((text, i) => ({ ...sources[i], text })) });
  assert.match((await reply('student', 'quiz rag'))[0], /Question 1\/3/);
});

test('offline excerpts keep prose that precedes code with attributes and comparisons', async () => {
  const text = 'Explain the scoring step clearly before you code it. Call score(model="small") and keep results where a > b in the ranked list.';
  const { reply } = createTutor({ retrieve: async () => [{ ...sources[0], text }] });
  assert.match((await reply('student', 'What is scoring?'))[0], /Explain the scoring step/);
});

test('an option that is itself a question can be chosen by its text', async () => {
  const ai = { generate: async () => ({ questions: [0, 1, 2].map((n) => ({
    question: 'Which question does step ' + n + ' ask?', options: ['Is it relevant?', 'Is it fast?', 'Is it cheap?', 'Is it new?'],
    answer: 0, explanation: 'Relevance first.', source: 1 })) }) };
  const { reply } = createTutor({ retrieve: async () => sources, ai });
  await reply('student', 'quiz rag');
  assert.match((await reply('student', 'is it relevant?'))[0], /Correct/);
});
