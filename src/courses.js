export const topics = {
  transformers: 'Transformers & LLMs',
  rag: 'RAG & production LLM apps',
  agents: 'AI agents',
  'fine-tuning': 'Fine-tuning & deployment',
  prompting: 'Prompt engineering',
  'tool-use': 'Prompting & tool use',
  'llms-from-scratch': 'Building LLMs from scratch',
  genai: 'GenAI foundations',
  systems: 'AI engineering systems',
  chatbots: 'Chatbots',
};

export const courses = [
  ['huggingface/course', 'transformers', /^chapters\/en\/chapter(?:1|2|3|5|6|11)\/[2-4]\.mdx$/],
  ['DataTalksClub/llm-zoomcamp', 'rag', /^(?:01-agentic-rag\/(?:03-rag|05-search|06-building-prompt|09-data-ingestion)|02-vector-search\/(?:02-embeddings|README)|0[3-6]-[^/]+\/README)\.md$/, 65],
  ['huggingface/agents-course', 'agents', /^units\/en\/(?:unit1\/(?:actions|agent-steps-and-structure|observations|thoughts|tools|what-are-agents)|bonus-unit2\/what-is-agent-observability-and-evaluation)\.mdx$/],
  ['microsoft/ai-agents-for-beginners', 'agents', /^0[1-9]-[^/]+\/README\.md$/],
  ['mlabonne/llm-course', 'fine-tuning', /^README\.md$/],
  ['dair-ai/Prompt-Engineering-Guide', 'prompting', /^pages\/(?:introduction\/(?:basics|elements|settings|tips)|techniques\/(?:zeroshot|fewshot|cot|consistency|rag))\.en\.mdx$/],
  ['anthropics/courses', 'tool-use', /^prompt_engineering_interactive_tutorial\/Anthropic 1P\/(?:0[1-9]_|10\.[123]_).*\.ipynb$/],
  ['rasbt/LLMs-from-scratch', 'llms-from-scratch', /^ch0[2-7]\/(?:01_main-chapter-code\/ch0[2-7]\.ipynb|README\.md)$/, 150],
  ['microsoft/generative-ai-for-beginners', 'genai', /^0[1-9]-[^/]+\/README\.md$/, 150],
  ['chiphuyen/aie-book', 'systems', /^(?:chapter-summaries|case-studies|study-notes|misalignment|appendix)\.md$/],
  ['langchain-ai/langchain-academy', 'chatbots', /^module-2\/(?:chatbot-external-memory|chatbot-summarization|trim-filter-messages)\.ipynb$/],
  ['gradio-app/gradio', 'chatbots', /^guides\/05_chatbots\/(?:01_creating-a-chatbot-fast|04_creating-a-custom-chatbot-with-blocks|05_chatbot-specific-events)\.md$/],
];
