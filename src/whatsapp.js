import { createHmac, timingSafeEqual } from 'node:crypto';

export const whatsappLimit = 4096;

export function splitMessage(message, limit = whatsappLimit) {
  const parts = [];
  let remaining = message;
  while (remaining.length > limit) {
    const newline = remaining.lastIndexOf('\n', limit - 1);
    const space = remaining.lastIndexOf(' ', limit - 1);
    let cut = newline >= limit / 2 ? newline + 1 : space >= limit / 2 ? space + 1 : limit;
    if (/[\uD800-\uDBFF]/.test(remaining[cut - 1])) cut--;
    parts.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut);
  }
  if (remaining) parts.push(remaining);
  return parts;
}

export function validSignature(body, signature, secret) {
  if (!secret || !Buffer.isBuffer(body) || !/^sha256=[a-fA-F0-9]{64}$/.test(signature ?? '')) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  const received = Buffer.from(signature.slice(7), 'hex');
  return timingSafeEqual(expected, received);
}

function list(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new TypeError('Expected array');
  return value;
}

function receivedMessages(payload, phoneId) {
  const messages = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TypeError('Expected object payload');
  }
  if (payload.object !== 'whatsapp_business_account') return messages;
  for (const entry of list(payload.entry)) {
    if (!entry || typeof entry !== 'object') throw new TypeError('Expected entry object');
    for (const change of list(entry.changes)) {
      if (!change || typeof change !== 'object') throw new TypeError('Expected change object');
      if (change.field !== 'messages' || (phoneId && change.value?.metadata?.phone_number_id !== phoneId)) continue;
      for (const message of list(change.value?.messages)) {
        if (!message || typeof message !== 'object') throw new TypeError('Expected message object');
        if (/^\d{5,20}$/.test(message.from ?? '') && typeof message.id === 'string' && message.id &&
            message.type === 'text' && typeof message.text?.body === 'string' && message.text.body.trim()) {
          messages.push(message);
        }
      }
    }
  }
  return messages;
}

export function mountWhatsApp(app, { raw, tutor, config, fetcher = fetch }) {
  const { verifyToken, secret, token, phoneId, graphVersion = 'v25.0' } = config;
  const recent = new Map();
  const queues = new Map();

  async function send(to, text) {
    const url = 'https://graph.facebook.com/' + encodeURIComponent(graphVersion) + '/' + encodeURIComponent(phoneId) + '/messages';
    const response = await fetcher(url, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body: text, preview_url: false } }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error('WhatsApp Graph HTTP ' + response.status);
  }

  app.get('/webhook', (req, res) => {
    const [mode, receivedToken, challenge] = ['hub.mode', 'hub.verify_token', 'hub.challenge'].map((key) => req.query[key]);
    if (!verifyToken || mode !== 'subscribe' || receivedToken !== verifyToken || typeof challenge !== 'string' || !challenge) {
      return res.sendStatus(403);
    }
    res.type('text').send(challenge);
  });

  app.post('/webhook', raw, (req, res) => {
    if (!validSignature(req.body, req.get('x-hub-signature-256'), secret)) return res.sendStatus(403);
    let messages;
    try {
      messages = receivedMessages(JSON.parse(req.body), phoneId);
    } catch {
      return res.sendStatus(400);
    }
    if (messages.length && (!token || !phoneId)) return res.sendStatus(503);
    res.sendStatus(200);
    for (const message of messages) {
      if (recent.has(message.id)) continue;
      if (recent.size >= 5000) recent.delete(recent.keys().next().value);
      recent.set(message.id, true);
      const pending = (queues.get(message.from) ?? Promise.resolve()).then(async () => {
        const replies = await tutor.reply('whatsapp:' + message.from, message.text.body);
        for (const part of replies.flatMap((reply) => splitMessage(reply))) await send(message.from, part);
      }).catch((error) => {
        console.error('WhatsApp reply failed:', error.message);
      }).finally(() => {
        if (queues.get(message.from) === pending) queues.delete(message.from);
      });
      queues.set(message.from, pending);
    }
  });
}
