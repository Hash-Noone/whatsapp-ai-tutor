import { readFileSync } from 'node:fs';
import { embeddingVersion } from './gemini.js';

const stop = new Set('a an and are as at be by can do for from how i in is it of on or that the this to use was what when where which with you your'.split(' '));
export const tokens = (text) => (text.toLowerCase().match(/[a-z][a-z0-9-]*/g) ?? [])
  .filter((word) => word.length > 1 && !stop.has(word))
  .map((word) => word.replace(/(?<=.{3})s$/, ''));

function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let product = 0, lengthA = 0, lengthB = 0;
  for (let i = 0; i < a.length; i++) {
    product += a[i] * b[i];
    lengthA += a[i] ** 2;
    lengthB += b[i] ** 2;
  }
  return product / Math.sqrt(lengthA * lengthB) || 0;
}

export function createRetriever({ chunks, embeddingVersion: version }, ai) {
  const frequency = new Map();
  const docs = chunks.map((chunk) => {
    const words = tokens(chunk.title + ' ' + chunk.title + ' ' + chunk.text);
    const counts = new Map();
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
    for (const word of counts.keys()) frequency.set(word, (frequency.get(word) ?? 0) + 1);
    return { chunk, counts, length: words.length };
  });
  const avg = docs.reduce((sum, doc) => sum + doc.length, 0) / docs.length || 1;
  const common = Math.min(3, Math.ceil(docs.length / 200));

  return async function retrieve(query, topic, limit = 6) {
    const words = [...new Set(tokens(query))];
    let vector;
    if (ai && version === embeddingVersion && docs.length) {
      try {
        vector = await ai.embedQuery(query);
      } catch (error) {
        console.warn(error.message + '; using keyword retrieval.');
      }
    }
    const known = words.filter((word) => (frequency.get(word) ?? 0) >= common).length;
    if (!topic && !vector && known * 2 < words.length) return [];
    const ranked = docs.filter(({ chunk }) => !topic || chunk.topic === topic)
      .map(({ chunk, counts, length }) => {
        let lexical = 0;
        let matched = 0;
        for (const word of words) {
          const count = counts.get(word) ?? 0;
          if (count) matched++;
          const df = frequency.get(word) ?? 0;
          if (count) lexical += Math.log(1 + (docs.length - df + 0.5) / (df + 0.5)) *
            (count * 2.2) / (count + 1.2 * (0.25 + 0.75 * length / avg));
        }
        const semantic = cosine(vector, chunk.vector);
        return { chunk, score: lexical / (3 + lexical) + Math.max(0, semantic - 0.25), eligible: topic || (vector ? lexical > 0 : matched > 0 && matched * 2 >= words.length) || semantic > 0.45 };
      })
      .filter(({ eligible }) => eligible)
      .sort((a, b) => b.score - a.score);
    const results = [];
    const occurrences = new Map();
    for (const { chunk } of ranked) {
      const count = occurrences.get(chunk.url) ?? 0;
      if (count >= 2) continue;
      occurrences.set(chunk.url, count + 1);
      results.push(chunk);
      if (results.length === limit) break;
    }
    if (topic && results.length < limit) {
      for (const { chunk } of ranked) {
        if (results.includes(chunk)) continue;
        results.push(chunk);
        if (results.length === limit) break;
      }
    }
    return results;
  };
}

export function loadIndex(path = 'data/index.json') {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    console.warn('No course index found; run npm run ingest, then restart.');
    return { chunks: [] };
  }
}
