# AI Tutor

A WhatsApp AI engineering tutor and companion learning website with cited Q&A, mini lessons followed by quizzes, and a straight-to-quiz mode. Both channels use the same tutor engine.

## Companion website

The homepage is a responsive learning dashboard: XP and rank across 15 levels, streaks, rotating daily challenges, all ten course topics, and a learning studio with cited answers and clickable quiz choices. It works immediately without WhatsApp. Browser learning uses a private, HTTP-only cookie that survives reloads and new tabs; browser storage is optional and used only for the current tab’s recent conversation.

To continue an existing WhatsApp profile, send **website** to the WhatsApp tutor, choose **Connect WhatsApp** on the site, and enter the private one-time code. Codes expire in ten minutes and cannot be reused. This proves access to the WhatsApp conversation without exposing phone numbers or accepting a typed phone number as authentication. After connecting, both channels share XP, rank, streak, daily goals, and the current lesson/quiz. The browser’s earlier profile is not merged. Connect while you have WhatsApp access; the browser then stays connected when WhatsApp is unavailable. Do not connect a shared browser: its cookie grants access to your learning profile. Clear site cookies to disconnect that browser.

Pairing requires both channels to use **the same server instance and private data volume**. Deploy this branch’s server to the WhatsApp webhook host as well as serving the website; a separate preview cannot connect to a different server’s codes or progress. Web sessions are persisted in `~/.whatsapp-ai-tutor/data/web-sessions.json`; override with `TUTOR_WEB_SESSIONS_PATH` on a private persistent volume. Only credential hashes are stored. Keep it alongside the progress file, outside the checkout. Active lessons and quizzes remain in memory and expire on server restart/eviction; XP and browser identity persist. The webpage supports installing to a home screen but needs a network connection (no offline service worker).

WhatsApp sends up to three new pairing codes per learner per minute; only the newest unused code works. The website allows up to five redemption attempts per client IP per minute and 100 across the server. Browser writes require the exact same origin. Session cookies are HttpOnly, SameSite=Lax, and Secure on HTTPS, and rotate when a browser pairs.

Web endpoints require HTTPS outside loopback development. If a reverse proxy terminates HTTPS, set `TUTOR_TRUST_PROXY` to the trusted proxy IPs/CIDRs (comma-separated). The proxy must preserve the public `Host`, overwrite `X-Forwarded-Proto`, sanitize `X-Forwarded-For`, and prevent direct access to its upstream.

The file-backed browser store is capped at 10,000 identities: at capacity new browsers receive 503 without disk writes, while existing credentials keep working. Keep previews behind sign-in; production internet exposure still requires edge-level abuse controls and a durable database/queue with session retention for multi-instance operation.

## Run the simulator

Requires Node.js 20.12+ and Git.

```sh
npm ci
cp .env.example .env
# Optional: set GEMINI_API_KEY in your environment or local .env.
npm run ingest
npm start
```

Open [http://localhost:3000](http://localhost:3000) and choose a lesson or quiz. In the learning studio, ask **What is RAG?**, send **learn rag** (then **ready**), or **quiz agents** (then click an answer or type **A**, **B**, **C**, or **D**). Send **topics**, **score**, **menu**, or **reset** at any time.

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

Install with `npm ci`, generate `data/index.json` using `npm run ingest` during setup (or supply the prebuilt index through the deployment runtime), and start with `npm start`. The server listens on the platform's `PORT` and defaults to `0.0.0.0:3000`; `/healthz` checks server availability. Set `GEMINI_API_KEY` through secret management, not in the repository. Keep preview access restricted to intended testers to protect API quota. Active lessons, quizzes, and the session score are in memory and clear on restart.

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
