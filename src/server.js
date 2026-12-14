import './env.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './app.js';
import { gemini } from './gemini.js';
import { createProgress } from './progress.js';
import { parseBool, parsePositiveInt, parseTrustProxy } from './rate-limit.js';
import { createRetriever, loadIndex } from './retrieval.js';
import { createTutor } from './tutor.js';

const ai = gemini(process.env.GEMINI_API_KEY, process.env.GEMINI_MODEL || undefined);
const progress = createProgress({
  path: process.env.TUTOR_PROGRESS_PATH || join(homedir(), '.whatsapp-ai-tutor', 'data', 'progress.json'),
  timeZone: process.env.TUTOR_TIME_ZONE || undefined,
});
const tutor = createTutor({ ai, progress, retrieve: createRetriever(loadIndex(), ai) });
const simulatorEnabled = parseBool(process.env.SIMULATOR_ENABLED, true);
const app = createApp({
  tutor,
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  simulator: {
    enabled: simulatorEnabled,
    rateLimit: {
      windowMs: parsePositiveInt(process.env.SIMULATOR_RATE_LIMIT_WINDOW_MS, 60_000),
      max: parsePositiveInt(process.env.SIMULATOR_RATE_LIMIT_MAX, 20),
      globalMax: parsePositiveInt(process.env.SIMULATOR_GLOBAL_RATE_LIMIT_MAX, 120),
    },
  },
  whatsapp: {
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN,
    secret: process.env.WHATSAPP_APP_SECRET,
    token: process.env.WHATSAPP_TOKEN,
    phoneId: process.env.WHATSAPP_PHONE_NUMBER_ID,
    graphVersion: process.env.WHATSAPP_GRAPH_VERSION || undefined,
  },
});
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';
app.listen(port, host, () => {
  console.log('AI Tutor listening on ' + host + ':' + port + ' (' + (ai ? 'Gemini enabled' : 'offline mode') + (simulatorEnabled ? '' : ', simulator disabled') + ')');
});
