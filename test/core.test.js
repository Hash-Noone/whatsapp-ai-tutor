import test from 'node:test';
import assert from 'node:assert/strict';
import { lessonText, chunkLesson } from '../src/chunks.js';
import { courses } from '../src/courses.js';
import { createRetriever } from '../src/retrieval.js';
import { createTutor } from '../src/tutor.js';
import { splitMessage } from '../src/whatsapp.js';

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
  assert.match((await reply('student', 'ready'))[0], /Question 1\/3/);
  await reply('student', 'B');
  assert.match((await reply('student', 'C'))[1], /Question 3\/3/);
  const [feedback, end] = await reply('student', 'D');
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

test('offline answers strip markup, prefer prose from distinct files, and title generic sections by path', async () => {
  const noisy = [
    { ...sources[0], text: '<div class="flex">\n<img src="x.png"/>\n</div>\n\n> [!TIP]\n> **Retrieval** grounds answers in an [evidence corpus](https://example.com) &amp; cites the passages it used.\n\n$code_demo_rag' },
    { ...sources[0], text: 'Retrieval appears again in the same file and should not crowd out other lessons.' },
    { ...sources[1], title: 'README', url: 'https://github.com/owner/course/blob/rev/05-retrieval/README.md' },
  ];
  const { reply } = createTutor({ retrieve: async () => noisy });
  const [answer] = await reply('student', 'What is retrieval?');
  assert.match(answer, /\[1\] Retrieval grounds answers in an evidence corpus & cites the passages it used\./);
  assert.doesNotMatch(answer, /<div|<img|\[!TIP\]|\*\*|\]\(|&amp;|\$code_|same file/);
  assert.match(answer, /owner\/course — 05-retrieval\n/);
});

test('Gemini citations are renumbered to the sources actually listed', async () => {
  const ai = { async generate() { return { text: 'Evaluation checks outputs [3], retrieval supplies context [1] via documents[3].' }; } };
  const { reply } = createTutor({ retrieve: async () => sources, ai });
  const [answer] = await reply('student', 'How is RAG evaluated?');
  assert.match(answer, /outputs \[1\], retrieval supplies context \[2\] via documents\[3\]/);
  assert.match(answer, /\[1\] owner\/course — Evaluation\n.*rev\/2\n\n\[2\] owner\/course — Retrieval\n.*rev\/0\n/);
});

test('keyword retrieval returns nothing for questions outside the course vocabulary', async () => {
  const chunks = Array.from({ length: 450 }, (_, i) => ({
    ...sources[i % 3], url: sources[0].url + i,
    text: i ? 'Retrieval augmented generation grounds a language model in an evidence corpus.' : 'Example input: what is the capital of France?',
  }));
  const retrieve = createRetriever({ chunks });
  assert.deepEqual(await retrieve('What is the capital of France?'), []);
  assert.deepEqual(await retrieve('What is it?'), []);
  assert.equal((await retrieve('How does retrieval use an evidence corpus?')).length, 6);
});

test('offline extracts render math and code as plain text and mark cut-off fragments', async () => {
  const technical = { ...sources[0], text: 'Self-attention compares each input $x^{(i)}$ with every other token using `softmax` weights so the context vector mixes relevant tokens.\n\n```python\nprint("hidden")\n```\n\n' + 'Retrieval lists - corpus - index - ranker '.repeat(20) };
  const { reply } = createTutor({ retrieve: async () => [technical, sources[1]] });
  const [answer] = await reply('student', 'How does self-attention weight tokens?');
  assert.match(answer, /input x\^\(i\) with every other token using softmax weights/);
  assert.doesNotMatch(answer, /\$|`|hidden/);
  assert.match(answer, /\[1\] [^\n]*[.!?…]\n/);
});
