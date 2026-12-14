import './env.js';
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync, writeFileSync, renameSync } from 'node:fs';
import { join, basename, extname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { courses } from './courses.js';
import { lessonText, chunkLesson } from './chunks.js';
import { gemini, embeddingVersion } from './gemini.js';

const cache = '.cache/repos';
const data = 'data';
const ai = gemini(process.env.GEMINI_API_KEY);

async function embed(texts) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await ai.embedDocuments(texts);
    } catch (error) {
      if (error.status !== 429 || !Number.isFinite(error.retryAfter) || attempt >= 2) throw error;
      const seconds = Math.min(Math.max(error.retryAfter + 1, 1), 65);
      console.log('Embedding quota reached; retrying in ' + seconds + 's.');
      await delay(seconds * 1000);
    }
  }
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

function curate([repo, topic, include]) {
  const dir = join(cache, repo.replace('/', '--'));
  if (!existsSync(join(dir, '.git'))) {
    git(['clone', '--depth', '1', '--filter=blob:none', '--no-checkout', 'https://github.com/' + repo + '.git', dir]);
  }
  const run = (...args) => git(['-C', dir, ...args]);
  const revision = run('rev-parse', 'HEAD').trim();
  const paths = run('ls-tree', '-r', '-z', '--name-only', revision).split('\0').filter((path) => include.test(path));
  const documents = paths.map((path) => {
    const raw = run('show', revision + ':' + path);
    const title = basename(path, extname(path)).replaceAll('_', ' ');
    const url = 'https://github.com/' + repo + '/blob/' + revision + '/' + path.split('/').map(encodeURIComponent).join('/');
    return chunkLesson(lessonText(path, raw), title).map((chunk) => ({ ...chunk, topic, repo, url }));
  });
  const result = [];
  const seen = new Set();
  const budget = 40;
  for (let row = 0; result.length < budget && documents.some((chunks) => row < chunks.length); row++) {
    for (const chunks of documents) {
      const chunk = chunks[row];
      if (!chunk || seen.has(chunk.text)) continue;
      result.push(chunk);
      seen.add(chunk.text);
      if (result.length === budget) break;
    }
  }
  if (!result.length) throw new Error('No lesson chunks matched ' + repo);
  console.log(repo + ': ' + paths.length + ' files, ' + result.length + ' chunks');
  return result;
}

mkdirSync(cache, { recursive: true });
mkdirSync(data, { recursive: true });
const chunks = courses.flatMap(curate);
let embedded = null;
if (ai) {
  try {
    for (let offset = 0; offset < chunks.length; offset += 32) {
      const batch = chunks.slice(offset, offset + 32);
      const vectors = await embed(batch.map(({ title, text }) => title + '\n' + text));
      batch.forEach((chunk, i) => { chunk.vector = vectors[i]; });
    }
    embedded = embeddingVersion;
  } catch (error) {
    console.warn(error.message + '; publishing a keyword-only index.');
    for (const chunk of chunks) delete chunk.vector;
  }
}
writeFileSync(join(data, 'index.json.tmp'), JSON.stringify({ embeddingVersion: embedded, chunks }));
renameSync(join(data, 'index.json.tmp'), join(data, 'index.json'));
console.log('Indexed ' + chunks.length + ' chunks (' + (embedded ?? 'keyword only') + ').');
