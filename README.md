# AI Tutor (WhatsApp and Web)

## Overview

AI Tutor helps learners study AI engineering through a WhatsApp bot and a companion website. Both channels use the same tutor engine and draw from curated public course materials.

## Problem Statement

AI engineering courses cover a lot of ground. It can be hard to find a short explanation, check it against the source, and practice what you learned without switching between materials. The tutor brings those steps into one conversation.

**Key Features**

- Ask a question and follow citations back to the course material.
- Work through mini lessons with follow-up quizzes, or go straight to a multiple-choice quiz.
- Study ten topics and track XP, rank across 15 levels, streaks, and rotating daily challenges.
- Start in the responsive web studio without WhatsApp, or link an existing WhatsApp profile to continue on the web.

## Tech Stack

- Node.js 20.12+ and Express 5 for the server; plain HTML, CSS, and JavaScript for the web studio.
- A generated course index and private JSON files for browser identities and learner progress.
- Optional Gemini generation and embeddings; Meta WhatsApp Cloud API for WhatsApp messaging.

### Run locally

Requires Node.js 20.12+ and Git.

```sh
npm ci
cp .env.example .env
# Optional: set GEMINI_API_KEY in your environment or local .env.
npm run ingest
npm start
```

Open [http://localhost:3000](http://localhost:3000) and choose a lesson or quiz. In the learning studio, ask **What is RAG?**, send **learn rag** (then **ready**), or **quiz agents** (then click an answer or type **A**, **B**, **C**, or **D**). Send **topics**, **score**, **menu**, or **reset** at any time.

### XP, daily tasks, and streaks

Earn 3 XP for asking a question, 12 XP for finishing a lesson (reply **ready**), 2 XP for an incorrect quiz answer or 5 XP for a correct one, and 10 XP for completing a quiz. You can climb all 15 levels, from Novice to Black Diamond, without taking a lesson. Use **level** or **profile** to see your rank, XP to the next level, and daily streak.

Use **daily** to see three rotating tasks and their XP bonuses. Tasks reset at local midnight; each additional consecutive day of use earns 5 XP. The server defaults to Africa/Lagos time; override it with the IANA timezone in `TUTOR_TIME_ZONE`.

XP, rank, and streak are stored in `~/.whatsapp-ai-tutor/data/progress.json` by default. Set `TUTOR_PROGRESS_PATH` to an ignored or external file on a persistent volume for hosting. Run a single app instance against this file and keep it private: WhatsApp profiles are keyed by phone number. In the simulator, independent tabs have separate profiles; reloading an existing tab retains its profile when browser storage is available. **reset** clears both session and saved progression for that profile.

## Deployment

The Express server can run locally or on an HTTPS host for a restricted preview and WhatsApp integration. No specific public deployment is documented here.

### Preview hosting

Install with `npm ci`, generate `data/index.json` using `npm run ingest` during setup (or supply the prebuilt index through the deployment runtime), and start with `npm start`. The server listens on the platform's `PORT` and defaults to `0.0.0.0:3000`; `/healthz` checks server availability. Set `GEMINI_API_KEY` through secret management, not in the repository.

Web endpoints require HTTPS outside localhost and set Secure cookies (HTTP is supported only for loopback development). Your TLS reverse proxy must overwrite `X-Forwarded-Proto` and prevent direct access to its upstream. Web endpoints have per-client and global request budgets. The file-backed browser store is capped at 10,000 identities: at capacity new browsers receive 503 without disk writes, while existing credentials keep working. Keep previews behind sign-in to protect API quota; public production use needs edge-level abuse controls.

### Meta WhatsApp Cloud API

1. In a Meta developer app with WhatsApp enabled, get the sending phone number ID and a token with `whatsapp_business_messaging` permission. Use a test recipient in the Meta console during setup.
2. On the server set `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TOKEN`, and `WHATSAPP_APP_SECRET` (the Meta app secret). Choose your own secret `WHATSAPP_VERIFY_TOKEN`. The Graph API version can be configured with `WHATSAPP_GRAPH_VERSION`.
3. Expose the server through your own HTTPS URL and set the WhatsApp callback to `https://YOUR_HOST/webhook` with that same verify token. Subscribe to the **messages** field for the WhatsApp Business Account.
4. Send **menu** from the allowed number. The server verifies each inbound payload signature before processing text messages and sends replies through the Graph API. With Gemini enabled, learner messages and selected course excerpts are sent to Gemini; phone numbers are not.

## Architecture & Design Decisions

The browser and WhatsApp share the tutor engine, so lessons, quizzes, and Q&A use the same retrieval and progression rules. Without Gemini, Q&A and lessons show cited course extracts and quizzes use fill-in-the-blank multiple choice. With Gemini, the bot generates grounded answers and concept quizzes; retrieval combines Gemini embeddings and keyword ranking when the index has vectors. If embedding quota is exhausted, ingestion can publish a keyword-only index; rerun it with a Gemini key and restart to load an embedded index.

### Companion website and account pairing

Browser learning uses a private, HTTP-only cookie that survives reloads and new tabs; browser storage is optional and used only for the current tab’s recent conversation. The website supports installing to a home screen but still needs a network connection (no offline service worker).

To continue an existing WhatsApp profile, send **website** to the WhatsApp tutor, choose **Connect WhatsApp** on the site, and enter the private one-time code. Codes expire in ten minutes and cannot be reused. This proves access to the WhatsApp conversation without exposing phone numbers or accepting a typed phone number as authentication. After connecting, both channels share XP, rank, streak, daily goals, and the current lesson or quiz. The browser’s earlier profile is not merged. Connect while you have WhatsApp access; the browser then stays connected when WhatsApp is unavailable. Do not connect a shared browser: its cookie grants access to your learning profile. Clear site cookies to disconnect that browser.

Pairing requires both channels to use **the same server instance and private data volume**. Serve the website from the server that hosts the WhatsApp webhook; a separate preview cannot connect to a different server’s codes or progress. Web sessions are persisted in `~/.whatsapp-ai-tutor/data/web-sessions.json`; override with `TUTOR_WEB_SESSIONS_PATH` on a private persistent volume. Only credential hashes are stored. Keep the file alongside the progress file, outside the checkout.

### Course curation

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

## Current Status

The companion website, WhatsApp integration, and profile pairing are implemented. Progress and browser identity persist, but active lessons, quizzes, session scores, and webhook deduplication are stored in memory. Active learning state is lost on restart or session eviction. The webhook acknowledges messages on receipt and logs asynchronous send failures.

### Tests

```sh
npm test
```

## Future Improvements

- Use a durable database with session retention before running multiple server instances.
- Add a persistent queue for retrying failed WhatsApp deliveries.

## Why This Project Exists

Learners should be able to go from a question to a source they can read and a quiz they can try. WhatsApp gives them a familiar place to start, and the companion site lets them keep learning when WhatsApp is unavailable.

## Author

Maintained by [Hash-Noone](https://github.com/Hash-Noone).
