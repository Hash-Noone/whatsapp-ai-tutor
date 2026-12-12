import test from 'node:test';
import assert from 'node:assert/strict';
import { lessonText, chunkLesson, citedChunks } from '../src/chunks.js';
import { courses } from '../src/courses.js';
import { embeddingVersion } from '../src/gemini.js';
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

test('citation URLs preserve original section lines through Markdown and MDX cleanup', () => {
  const url = 'https://github.com/owner/course/blob/rev/guide.mdx';
  const raw = [
    '---', 'title: Guide', '---', 'import Diagram from "./Diagram"',
    '<!-- hidden', 'metadata -->',
    'Introductory text for material with no heading.',
    '## Attention[[attention]]',
    'Attention helps a model decide which tokens are relevant.',
    '~~~~', '~~~', '## Not a heading inside this example', '~~~~',
    '## Attention',
    'A repeated heading still points to its own section.',
  ].join('\n');
  assert.deepEqual(citedChunks('guide.mdx', raw, 'Guide', url).map(({ title, url }) => [title, url]), [
    ['Guide', url + '?plain=1#L7'],
    ['Attention', url + '?plain=1#L8'],
    ['Attention', url + '?plain=1#L14'],
  ]);
});

test('notebook citations map headings back to original JSON source lines, not cell outputs', () => {
  const url = 'https://github.com/owner/course/blob/rev/course.ipynb';
  const raw = JSON.stringify({ cells: [
    { cell_type: 'code', source: ['## Shared heading'], outputs: [{ text: '## Shared heading' }] },
    { metadata: { source: '## Shared heading' }, cell_type: 'markdown',
      source: ['## Shared heading\n', 'This is the Markdown passage used by the tutor.\n'] },
    { cell_type: 'markdown', source: '## Another heading\nA Markdown cell can also store its content as a single string.' },
  ] }, null, 2);
  const lines = raw.split('\n');
  assert.deepEqual(citedChunks('course.ipynb', raw, 'Course', url).map(({ title, url }) => [
    title, lines[Number(url.split('#L')[1]) - 1]?.trim(),
  ]), [
    ['Shared heading', JSON.stringify('## Shared heading\n') + ','],
    ['Another heading', '"source": ' + JSON.stringify('## Another heading\nA Markdown cell can also store its content as a single string.')],
  ]);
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

test('ranked Q&A keeps file diversity across section anchors and skips vague and emoji-only questions', async () => {
  const chunks = Array.from({ length: 4 }, (_, i) => ({
    ...sources[0], url: sources[0].url + '?plain=1#L' + (i + 1),
  }));
  let embedded = 0;
  const ai = { async embedQuery() { embedded++; return []; } };
  const retrieve = createRetriever({ chunks });
  assert.equal((await retrieve('retrieval')).length, 2);
  assert.equal((await retrieve('retrieval', 'rag')).length, 4);
  const hybrid = createRetriever({ chunks, embeddingVersion }, ai);
  assert.deepEqual(await hybrid('How does it work?'), []);
  assert.deepEqual(await hybrid('🤔'), []);
  assert.equal(embedded, 0);
});

test('document headings make generic subsections discoverable for specific questions', async () => {
  const url = 'https://github.com/owner/course/blob/rev/chatbot.md';
  const [goals] = citedChunks('chatbot.md', [
    '# Chatbot with message summarization',
    '## Goals',
    'Use a running summary to compress the conversation instead of discarding older messages.',
  ].join('\n'), 'Chatbot', url);
  const simple = { title: 'Chatbot demo', text: 'Choose any message to display in the chat history.', url: url + '-demo' };
  const retrieve = createRetriever({ chunks: [simple, goals] });
  assert.equal((await retrieve('How does summarizing messages help a chatbot?'))[0]?.title, 'Goals');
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

test('offline Q&A does not cite passages supported only by a generic word or a different model version', async () => {
  const source = {
    ...sources[0], title: 'GPT-4', text: 'This recipe uses an AI model, GPT-4, with a large context window.',
  };
  const { reply } = createTutor({ retrieve: async () => [source] });
  assert.match((await reply('learner', 'What is the context window for GPT-4?'))[0], /\*Sources\*/);
  for (const question of ['What is the recipe for sourdough bread?', 'What is the context window for GPT-12?']) {
    const [answer] = await reply('learner', question);
    assert.match(answer, /couldn’t find supporting material/);
    assert.doesNotMatch(answer, /\*Sources\*/);
  }
});

test('offline Q&A requires the exact dotted model version in its source', async () => {
  const base = { ...sources[0], title: 'GPT-4', text: 'GPT-4 has a large context window.' };
  const versioned = { ...sources[1], title: 'GPT-4.7', text: 'GPT-4.7 has a large context window.' };
  const question = 'What is the context window for GPT-4.7?';
  const { reply } = createTutor({ retrieve: createRetriever({ chunks: [base, versioned] }) });
  const [answer] = await reply('learner', question);
  assert(answer.includes(versioned.url));
  assert(!answer.includes(base.url));
  const { reply: replyWithoutVersion } = createTutor({ retrieve: createRetriever({ chunks: [base] }) });
  assert.match((await replyWithoutVersion('learner', question))[0], /couldn’t find supporting material/);
});

test('offline Q&A treats spaced and hyphenated model variants as the same exact identifier', async () => {
  const mini = { ...sources[0], title: 'GPT-5.4 Mini', text: 'GPT-5.4 Mini is cheaper per token.' };
  const base = { ...sources[1], title: 'GPT-5.4', text: 'GPT-5.4 has a different price per token.' };
  const nano = { ...sources[2], title: 'gpt-5.4-nano', text: 'GPT-5.4 Nano has a different price per token.' };
  for (const [query, source] of [
    ['What is the price per token for GPT-5.4 Mini?', { ...mini, title: 'gpt-5.4-mini', text: 'gpt-5.4-mini is cheaper per token.' }],
    ['What is the price per token for gpt-5.4-mini?', mini],
  ]) {
    const { reply } = createTutor({ retrieve: createRetriever({ chunks: [base, nano, source] }) });
    const [answer] = await reply('learner', query);
    assert(answer.includes(mini.url));
    assert(!answer.includes(base.url));
    assert(!answer.includes(nano.url));
  }
});

test('offline Q&A recognizes a paraphrase for RAG without relaxing the evidence threshold', async () => {
  const grounding = {
    ...sources[0], title: 'Retrieval Augmented Generation (RAG)',
    text: 'Grounding answers in retrieved context helps mitigate the problem of hallucination.',
  };
  const general = {
    ...sources[1], title: 'Streaming chatbots',
    text: 'Streaming responses reduces latency and improves the chatbot experience.',
  };
  const { reply } = createTutor({ retrieve: createRetriever({ chunks: [general, grounding] }) });
  const [answer] = await reply('learner', 'How do retrieval and generation reduce chatbot hallucinations?');
  assert(answer.includes(grounding.url));
  assert(!answer.includes(general.url));
});

test('offline Q&A finds passages comparing retrieval and generation as separate stages', async () => {
  const stages = {
    ...sources[0], title: 'Retrieval plus generation',
    text: 'Generation is the LLM producing text, and retrieval is search. We retrieve relevant documents and use them to augment what the LLM generates.',
  };
  const imageGeneration = {
    ...sources[1], title: 'Image generation', text: 'Learn how image generation models differ in capability and quality.',
  };
  const { reply } = createTutor({ retrieve: createRetriever({ chunks: [stages, imageGeneration] }) });
  const [answer] = await reply('learner', 'How do retrieval and generation differ?');
  assert.match(answer, /Generation is the LLM producing text, and retrieval is search/);
  assert(answer.includes(stages.url));
  assert(!answer.includes(imageGeneration.url));
});

test('generated Q&A rejects out-of-range references, uncited paragraphs and model-supplied links', async () => {
  for (const text of [
    'Retrieval uses a corpus. [10]',
    'Retrieval uses a corpus. [1]\n\nHere is an unsupported bonus claim.',
    'Retrieval uses a corpus. [1] https://github.com/fake/repo',
  ]) {
    const ai = { async generate() { return { text }; } };
    const { reply } = createTutor({ ai, retrieve: async () => sources });
    const [answer] = await reply('learner', 'What is RAG?');
    assert.match(answer, /From the curated courses/);
    assert.doesNotMatch(answer, /bonus claim|github\.com\/fake|\[10\]/);
  }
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
