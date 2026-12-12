import './env.js';
import { createApp } from './app.js';
import { gemini } from './gemini.js';
import { createRetriever, loadIndex } from './retrieval.js';
import { createTutor } from './tutor.js';

const ai = gemini(process.env.GEMINI_API_KEY, process.env.GEMINI_MODEL || undefined);
const tutor = createTutor({ ai, retrieve: createRetriever(loadIndex(), ai) });
const app = createApp({
  tutor,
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
  console.log('AI Tutor listening on ' + host + ':' + port + ' (' + (ai ? 'Gemini enabled' : 'offline mode') + ')');
});
