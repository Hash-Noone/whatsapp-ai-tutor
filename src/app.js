import express from 'express';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { mountWhatsApp, splitMessage } from './whatsapp.js';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));

export function createApp({ tutor, whatsapp = {}, fetcher = fetch }) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'");
    next();
  });
  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  mountWhatsApp(app, { raw: express.raw({ type: 'application/json', limit: '256kb' }), tutor, config: whatsapp, fetcher });
  app.post('/api/simulate', express.json({ limit: '16kb' }), async (req, res) => {
    const { sessionId = randomUUID(), message } = req.body ?? {};
    if (typeof sessionId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(sessionId) ||
        typeof message !== 'string' || message.length > 4096 || !message.trim()) {
      return res.status(400).json({ error: 'Send a nonempty message up to 4096 characters and, optionally, a UUID sessionId.' });
    }
    const replies = await tutor.reply('simulator:' + sessionId, message);
    res.set('Cache-Control', 'no-store').json({ sessionId, replies: replies.flatMap((reply) => splitMessage(reply)) });
  });
  app.use(express.static(publicDir));
  app.use((error, _req, res, _next) => {
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500 ? error.status : 500;
    if (status === 500) console.error('Request failed:', error.message);
    res.status(status).json({ error: status === 500 ? 'The tutor could not reply. Please try again.' : 'Invalid request.' });
  });
  return app;
}
