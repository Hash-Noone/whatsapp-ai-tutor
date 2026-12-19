import express from 'express';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { mountWhatsApp, splitMessage } from './whatsapp.js';
import { createWebSessions } from './web-sessions.js';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));

export function createApp({ tutor, whatsapp = {}, fetcher = fetch, webSessions = createWebSessions() }) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'");
    next();
  });
  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  const budgets = new Map();
  function budget(key, limit) {
    const now = Date.now();
    for (const [key, value] of budgets) if (value.until <= now) budgets.delete(key);
    const entry = budgets.get(key) ?? { count: 0, until: now + 60_000 };
    budgets.set(key, entry);
    return ++entry.count <= limit;
  }
  app.use('/api/web', express.json({ limit: '16kb' }), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(req.hostname);
    const secure = req.secure || req.get('x-forwarded-proto') === 'https';
    if (!local && !secure) return res.status(426).json({ error: 'Open the website over HTTPS to protect your learning profile.' });
    if (req.method !== 'GET' && req.get('origin')) {
      let origin;
      try { origin = new URL(req.get('origin')).host; } catch {}
      if (origin !== req.get('host')) return res.sendStatus(403);
    }
    if (!budget('ip:' + req.ip, 90)) return res.status(429).json({ error: 'A little breather! Please try again in a minute.' });
    const token = req.get('cookie')?.split(';').map((part) => part.trim()).find((part) => part.startsWith('tutor_session='))?.slice(14);
    try { req.learner = webSessions.open(token); }
    catch (error) {
      if (error.status === 503) return res.status(503).json({ error: 'Browser session capacity reached. Existing browsers can continue; please try again later.' });
      throw error;
    }
    res.cookie('tutor_session', req.learner.token, { httpOnly: true, sameSite: 'lax', secure: secure || !local, maxAge: 365 * 24 * 60 * 60_000, path: '/' });
    next();
  });
  const state = (learner) => ({ ...tutor.state(learner.id), linked: learner.linked });
  app.get('/api/web/session', (req, res) => res.json(state(req.learner)));
  app.post('/api/web/message', async (req, res) => {
    const message = req.body?.message;
    if (typeof message !== 'string' || !message.trim() || message.length > 4096) return res.status(400).json({ error: 'Enter a message up to 4096 characters.' });
    if (!budget('learner:' + req.learner.id, 20) || !budget('ai:global', 100)) return res.status(429).json({ error: 'You’re moving fast! Try again in a minute.' });
    let replies;
    try { replies = await tutor.reply(req.learner.id, message, { expectedRevision: req.body.expectedRevision ?? null }); }
    catch (error) {
      if (error.status === 409) return res.status(409).json({ error: error.message, ...state(req.learner) });
      throw error;
    }
    res.json({ replies, ...state(req.learner) });
  });
  app.post('/api/web/link', (req, res) => {
    if (!budget('link:' + req.ip, 5)) return res.status(429).json({ error: 'Too many codes. Try again in a minute.' });
    if (typeof req.body?.code !== 'string' || req.body.code.length > 32 || !webSessions.link(req.learner.token, req.body.code)) {
      return res.status(400).json({ error: 'That code is invalid or expired. Send website to your WhatsApp tutor for a new one.' });
    }
    res.json(state(webSessions.open(req.learner.token)));
  });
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
