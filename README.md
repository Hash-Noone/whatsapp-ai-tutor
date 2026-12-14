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

## XP, daily tasks, and streaks

Earn 3 XP for asking a question, 12 XP for finishing a lesson (reply **ready**), 2 XP for an incorrect quiz answer or 5 XP for a correct one, and 10 XP for completing a quiz. You can climb all 15 levels, from Novice to Black Diamond, without taking a lesson. Use **level** or **profile** to see your rank, XP to the next level, and daily streak.

Use **daily** to see three rotating tasks and their XP bonuses. Tasks reset at local midnight; each additional consecutive day of use earns 5 XP. The server defaults to Africa/Lagos time; override it with the IANA timezone in `TUTOR_TIME_ZONE`.

XP, rank, and streak are stored in `~/.whatsapp-ai-tutor/data/progress.json` by default. Set `TUTOR_PROGRESS_PATH` to an ignored or external file on a persistent volume for hosting. Run a single app instance against this file and keep it private: WhatsApp profiles are keyed by phone number. In the simulator, independent tabs have separate profiles; reloading an existing tab retains its profile when browser storage is available. **reset** clears both session and saved progression for that profile.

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
| chatbots | [LangChain Academy](https://github.com/langchain-ai/langchain-academy) (MIT; conversation memory and summarization), [Gradio](https://github.com/gradio-app/gradio) (Apache-2.0; chatbot interfaces, streaming, and message events) |

Try **learn chatbots** for a lesson or **quiz chatbots** to start testing right away.

Ingestion reuses cached revisions; move the ignored `.cache/repos/` directory aside before ingesting if you want fresh upstream revisions. Neither the cloned materials nor the generated index is tracked.

## Preview hosting

Install with `npm ci`, generate `data/index.json` using `npm run ingest` during setup (or supply the prebuilt index through the deployment runtime), and start with `npm start`. The server listens on the platform's `PORT` and defaults to `0.0.0.0:3000`; `/healthz` checks server availability. Set `GEMINI_API_KEY` through secret management, not in the repository. For public WhatsApp deployments, set `SIMULATOR_ENABLED=false` to disable `/api/simulate` and the web simulator so anonymous traffic cannot exhaust Gemini quota. When enabled, `/api/simulate` is rate-limited by default to 20 requests/minute per IP (`SIMULATOR_RATE_LIMIT_MAX`, `SIMULATOR_RATE_LIMIT_WINDOW_MS`) and 120 requests/minute globally (`SIMULATOR_GLOBAL_RATE_LIMIT_MAX`); only set `TRUST_PROXY` (e.g. `loopback`, the proxy's address/subnet, or `1` when the origin is unreachable directly) behind a trusted reverse proxy so direct callers cannot spoof `X-Forwarded-For`. Active lessons, quizzes, and the session score are in memory and clear on restart.

## Meta WhatsApp Cloud API

1. In a Meta developer app with WhatsApp enabled, get the sending phone number ID and a token with `whatsapp_business_messaging` permission. Use a test recipient in the Meta console during setup.
2. On the server set `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TOKEN`, and `WHATSAPP_APP_SECRET` (the Meta app secret). Choose your own secret `WHATSAPP_VERIFY_TOKEN`. The Graph API version can be configured with `WHATSAPP_GRAPH_VERSION`.
3. Expose the server through your own HTTPS URL and set the WhatsApp callback to `https://YOUR_HOST/webhook` with that same verify token. Subscribe to the **messages** field for the WhatsApp Business Account.
4. Send **menu** from the allowed number. The server verifies each inbound payload signature before processing text messages and sends replies through the Graph API. With Gemini enabled, learner messages and selected course excerpts are sent to Gemini; phone numbers are not.

This version keeps active WhatsApp lessons, quizzes, session scores, and webhook deduplication in memory. It acknowledges messages on receipt and logs asynchronous send failures; a production rollout needing guaranteed retry delivery should use a persistent queue.

## Tests

```sh
npm test
```
