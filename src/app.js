import express from 'express';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { mountWhatsApp, splitMessage } from './whatsapp.js';
import { createWebSessions } from './web-sessions.js';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));

export function createApp({ tutor, whatsapp = {}, fetcher = fetch, webSessions = createWebSessions(), trustProxy = false }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);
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
  app.use('/api/web', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    let target;
    try { target = new URL(req.protocol + '://' + req.get('host')); } catch {}
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(target?.hostname);
    if (!local && !req.secure) return res.status(426).json({ error: 'Open the website over HTTPS to protect your learning profile.' });
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (!target || req.get('origin') !== target.origin) {
        return res.status(403).json({ error: 'Open the companion website to make this request.' });
      }
    }
    if (!budget('ip:' + req.ip, 90)) return res.status(429).json({ error: 'A little breather! Please try again in a minute.' });
    req.webToken = req.get('cookie')?.split(';').map((part) => part.trim()).find((part) => part.startsWith('tutor_session='))?.slice(14);
    next();
  });
  const json = express.json({ limit: '16kb' });
  function setSessionCookie(req, res, token) {
    res.cookie('tutor_session', token, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 365 * 24 * 60 * 60_000, path: '/' });
  }
  function openSession(req, res) {
    let learner;
    try { learner = webSessions.open(req.webToken); }
    catch (error) {
      if (error.status !== 503) throw error;
      res.status(503).json({ error: 'Browser session capacity reached. Existing browsers can continue; please try again later.' });
      return null;
    }
    if (!learner) {
      res.status(401).json({ error: 'This browser session is no longer valid. Refresh, or clear this site’s cookies if the problem persists.' });
      return null;
    }
    if (learner.token !== req.webToken) setSessionCookie(req, res, learner.token);
    return learner;
  }
  const state = (learner) => ({ ...tutor.state(learner.id), linked: learner.linked });
  app.get('/api/web/session', (req, res) => {
    const learner = openSession(req, res);
    if (learner) res.json(state(learner));
  });
  app.post('/api/web/message', json, async (req, res) => {
    const message = req.body?.message;
    if (typeof message !== 'string' || !message.trim() || message.length > 4096) return res.status(400).json({ error: 'Enter a message up to 4096 characters.' });
    const learner = openSession(req, res);
    if (!learner) return;
    if (!budget('learner:' + learner.id, 20) || !budget('ai:global', 100)) return res.status(429).json({ error: 'You’re moving fast! Try again in a minute.' });
    let replies;
    try { replies = await tutor.reply(learner.id, message, { expectedRevision: req.body.expectedRevision ?? null }); }
    catch (error) {
      if (error.status === 409) return res.status(409).json({ error: error.message, ...state(learner) });
      throw error;
    }
    res.json({ replies, ...state(learner) });
  });
  app.post('/api/web/link', (req, res, next) => {
    if (!budget('link:' + req.ip, 5) || !budget('link:global', 100)) {
      return res.status(429).json({ error: 'Too many codes. Try again in a minute.' });
    }
    next();
  }, json, (req, res) => {
    const code = req.body?.code;
    const learner = typeof code === 'string' && code.length <= 32 && webSessions.link(req.webToken, code);
    if (!learner) {
      return res.status(400).json({ error: 'That code is invalid or expired. Send website to your WhatsApp tutor for a new one.' });
    }
    setSessionCookie(req, res, learner.token);
    res.json(state(learner));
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
