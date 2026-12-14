const embeddingModel = 'gemini-embedding-001';
export const embeddingVersion = embeddingModel + ':256';
const base = 'https://generativelanguage.googleapis.com/v1beta/models/';

export function gemini(key, model = 'gemini-3.5-flash-lite', fetcher = fetch) {
  if (!key) return null;

  async function request(route, body) {
    const response = await fetcher(base + route, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });
    if (!response.ok) {
      const error = new Error('Gemini HTTP ' + response.status);
      error.status = response.status;
      if (response.status === 429) {
        const body = await response.json().catch(() => ({}));
        const delay = body.error?.details?.find((detail) => detail.retryDelay)?.retryDelay;
        error.retryAfter = Number.parseFloat(response.headers.get('retry-after') || delay);
      }
      throw error;
    }
    return response.json();
  }

  function embeddingInput(text, taskType) {
    return { content: { parts: [{ text }] }, taskType, outputDimensionality: 256 };
  }

  return {
    async embedDocuments(texts) {
      const { embeddings } = await request(embeddingModel + ':batchEmbedContents', {
        requests: texts.map((text) => ({
          model: 'models/' + embeddingModel, ...embeddingInput(text, 'RETRIEVAL_DOCUMENT'),
        })),
      });
      if (embeddings?.length !== texts.length) throw new Error('Gemini returned incomplete embeddings');
      return embeddings.map(({ values }) => values);
    },
    async embedQuery(text) {
      const { embedding } = await request(embeddingModel + ':embedContent', embeddingInput(text, 'RETRIEVAL_QUERY'));
      return embedding.values;
    },
    async generate(system, input, responseSchema) {
      const response = await request(encodeURIComponent(model) + ':generateContent', {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ parts: [{ text: JSON.stringify(input) }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema, temperature: 0.25 },
      });
      const parts = response.candidates?.[0]?.content?.parts ?? [];
      return JSON.parse(parts.filter((part) => !part.thought).map((part) => part.text).join(''));
    },
  };
}
