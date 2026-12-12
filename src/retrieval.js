import { readFileSync } from 'node:fs';
import { embeddingVersion } from './gemini.js';

const stop = new Set('a an and are as at be between by can could did do does for from had has have help how i in is it its make me of on or should that the their them these they this those to use was were what when where which who why will with work would you your'.split(' '));
const ragParaphrase = /\bretrieval and generation\b/gi;

function tokens(text) {
  const normalized = text.toLowerCase()
    .replace(/\bretrieval[- ]augmented (?:generation|language models?)\b/g, 'rag')
    .replace(/\b([a-z][a-z0-9-]*\d(?:\.\d+)+)[ \t]+(flash|lite|max|mini|nano|preview|pro|turbo|ultra)\b/g, '$1-$2');
  return (normalized.match(/[a-z][a-z0-9-]*(?:(?<=\d)\.\d+[a-z0-9-]*)*/g) ?? [])
    .filter((word) => word.length > 1 && !stop.has(word))
    .map((word) => /\d/.test(word) ? word : word.replace(/^summar(?:y|ies)$/, 'summariz')
      .replace(/(?<=.{3})s$/, '').replace(/iz(?:ation|ing|e|ed)$/, 'iz'));
}

function queryTerms(query) {
  const literal = [...new Set(tokens(query))];
  const folded = query.replace(ragParaphrase, 'rag');
  return folded === query ? [literal] : [literal, [...new Set(tokens(folded))]];
}

export function hasQuerySupport(query, { title, text }) {
  const available = new Set(tokens(title + ' ' + text));
  const alternatives = queryTerms(query);
  return alternatives.some((terms, index) => {
    if (alternatives.length > 1 && index === 0 && !['retrieval', 'generation'].every((term) => available.has(term))) return false;
    if (terms.some((term) => (term === 'rag' || /\d/.test(term)) && !available.has(term))) return false;
    const matched = terms.filter((term) => available.has(term)).length;
    return matched >= (terms.length > 1 ? Math.max(2, Math.ceil(terms.length / 2)) : 1);
  });
}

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
    const documentTerms = new Set(tokens(chunk.documentTitle ?? ''));
    const words = tokens(chunk.title + ' ' + chunk.title + ' ' + chunk.text);
    const counts = new Map();
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
    for (const word of counts.keys()) frequency.set(word, (frequency.get(word) ?? 0) + 1);
    return { chunk, counts, documentTerms, length: words.length };
  });
  const avg = docs.reduce((sum, doc) => sum + doc.length, 0) / docs.length || 1;

  return async function retrieve(query, topic, limit = 6) {
    const words = [...new Set(queryTerms(query).flat())];
    if (!topic && !words.length && !/(?=[^\x00-\x7f])\p{L}/u.test(query)) return [];
    let vector;
    if (ai && version === embeddingVersion && docs.length) {
      try {
        vector = await ai.embedQuery(query);
      } catch (error) {
        console.warn(error.message + '; using keyword retrieval.');
      }
    }
    const ranked = docs.filter(({ chunk }) => !topic || chunk.topic === topic)
      .map(({ chunk, counts, documentTerms, length }) => {
        let lexical = 0;
        let matched = 0;
        let context = 0;
        for (const word of words) {
          const count = counts.get(word) ?? 0;
          const df = frequency.get(word) ?? 0;
          if (documentTerms.has(word)) context++;
          if (count) {
            matched++;
            lexical += Math.log(1 + (docs.length - df + 0.5) / (df + 0.5)) *
              (count * 2.2) / (count + 1.2 * (0.25 + 0.75 * length / avg));
          }
        }
        const semantic = cosine(vector, chunk.vector);
        const coverage = (0.5 * matched + 0.25 * context) / (words.length || 1);
        return { chunk, score: lexical / (3 + lexical) + coverage + Math.max(0, semantic - 0.25),
          eligible: topic || matched > 0 || context > 0 || semantic > 0.45 };
      })
      .filter(({ eligible }) => eligible)
      .sort((a, b) => b.score - a.score);
    const results = [];
    const occurrences = new Map();
    for (const { chunk } of ranked) {
      const file = chunk.url.split(/[?#]/, 1)[0];
      const count = occurrences.get(file) ?? 0;
      if (count >= 2) continue;
      occurrences.set(file, count + 1);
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
