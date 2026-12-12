# AI Tutor

A WhatsApp AI engineering tutor with cited Q&A, mini lessons followed by quizzes, and a straight-to-quiz mode. The web simulator and Meta webhook use the same tutor engine.

## Run the simulator

Requires Node.js 20.12+ and Git.

```sh
npm ci
cp .env.example .env
# Optional: set GEMINI_API_KEY in your environment or local .env.
npm run ingest
npm start
```

Open [http://localhost:3000](http://localhost:3000). Try **What is RAG?**, **learn rag** (then **ready**), or **quiz agents** (then answer **A**, **B**, **C**, or **D**). Send **topics**, **score**, **menu**, or **reset** at any time.

Without Gemini, Q&A and lessons show cited course extracts and quizzes use fill-in-the-blank multiple choice. With Gemini, the bot generates grounded answers and concept quizzes; retrieval combines Gemini embeddings and keyword ranking when the index has vectors. If embedding quota is exhausted, ingestion can publish a keyword-only index; rerun it with a Gemini key and restart to load an embedded index.

## Course curation

The English path allowlists and topic labels live in [src/courses.js](src/courses.js). Ingestion uses shallow partial Git clones under `.cache/repos/`; it reads matching Markdown/MDX or notebook Markdown cells without executing notebook code, then balances lesson chunks across files. Citations link to the source file at the ingested Git revision. Original materials remain with their respective projects.

| Topic command | Curated source |
| --- | --- |
| transformers | [Hugging Face LLM Course](https://github.com/huggingface/course) |
| rag | [DataTalksClub LLM Zoomcamp](https://github.com/DataTalksClub/llm-zoomcamp) |
| agents | [Hugging Face Agents Course](https://github.com/huggingface/agents-course), [Microsoft AI Agents for Beginners](https://github.com/microsoft/ai-agents-for-beginners) |
| fine-tuning | [mlabonne LLM Course](https://github.com/mlabonne/llm-course) |
| prompting | [Prompt Engineering Guide](https://github.com/dair-ai/Prompt-Engineering-Guide) |
| tool-use | [Anthropic Courses](https://github.com/anthropics/courses) |
| llms-from-scratch | [LLMs from Scratch](https://github.com/rasbt/LLMs-from-scratch) |
| genai | [Microsoft Generative AI for Beginners](https://github.com/microsoft/generative-ai-for-beginners) |
| systems | [AI Engineering](https://github.com/chiphuyen/aie-book) |

Ingestion reuses cached revisions; move the ignored `.cache/repos/` directory aside before ingesting if you want fresh upstream revisions. Neither the cloned materials nor the generated index is tracked.

## Preview hosting

Install with `npm ci`, generate `data/index.json` using `npm run ingest` during setup (or supply the prebuilt index through the deployment runtime), and start with `npm start`. The server listens on the platform's `PORT` and defaults to `0.0.0.0:3000`; `/healthz` checks server availability. Set `GEMINI_API_KEY` through secret management, not in the repository. Keep preview access restricted to intended testers to protect API quota. Simulator progress is per tab and in memory; restarting the server clears it.

## Meta WhatsApp Cloud API

1. In a Meta developer app with WhatsApp enabled, get the sending phone number ID and a token with `whatsapp_business_messaging` permission. Use a test recipient in the Meta console during setup.
2. On the server set `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TOKEN`, and `WHATSAPP_APP_SECRET` (the Meta app secret). Choose your own secret `WHATSAPP_VERIFY_TOKEN`. The Graph API version can be configured with `WHATSAPP_GRAPH_VERSION`.
3. Expose the server through your own HTTPS URL and set the WhatsApp callback to `https://YOUR_HOST/webhook` with that same verify token. Subscribe to the **messages** field for the WhatsApp Business Account.
4. Send **menu** from the allowed number. The server verifies each inbound payload signature before processing text messages and sends replies through the Graph API. With Gemini enabled, learner messages and selected course excerpts are sent to Gemini; phone numbers are not.

This version keeps WhatsApp progress and webhook deduplication in memory. It acknowledges messages on receipt and logs asynchronous send failures; a production rollout needing durable progress or guaranteed retry delivery should use a persistent store and queue.

## Tests

```sh
npm test
```
