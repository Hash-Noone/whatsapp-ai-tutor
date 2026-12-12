const messages = document.querySelector('#messages');
const composer = document.querySelector('#composer');
const input = document.querySelector('#message');
const send = document.querySelector('#send');
const status = document.querySelector('#status');
const actions = [...document.querySelectorAll('[data-message]')];
const sessionKey = 'ai-tutor.session';
let sessionId;
try {
  sessionId = sessionStorage.getItem(sessionKey) || undefined;
} catch {}
let busy = false;

function append(text, kind = '') {
  const bubble = document.createElement('article');
  bubble.className = 'bubble ' + kind;
  if (kind) {
    bubble.textContent = text;
  } else {
    for (const part of text.split(/(https:\/\/github\.com\/[^\s]+|\*[^*\n]+\*)/g)) {
      if (/^https:\/\/github\.com\//.test(part)) {
        const link = document.createElement('a');
        link.href = part;
        link.textContent = part;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        bubble.append(link);
      } else if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
        const strong = document.createElement('strong');
        strong.textContent = part.slice(1, -1);
        bubble.append(strong);
      } else {
        bubble.append(document.createTextNode(part));
      }
    }
  }
  messages.append(bubble);
  messages.scrollTop = messages.scrollHeight;
  return bubble;
}

async function reply(message) {
  if (busy || !message) return;
  busy = true;
  send.disabled = true;
  actions.forEach((button) => { button.disabled = true; });
  append(message, 'mine');
  status.textContent = 'AI Tutor is replying';
  const pending = append('AI Tutor is replying…', 'pending');
  try {
    const response = await fetch('./api/simulate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, message }),
    });
    const result = await response.json();
    if (!response.ok) {
      const error = new Error(result.error);
      if (response.status === 429 || response.status === 404) error.userMessage = result.error;
      throw error;
    }
    sessionId = result.sessionId;
    try {
      sessionStorage.setItem(sessionKey, sessionId);
    } catch {}
    pending.remove();
    for (const text of result.replies) append(text);
  } catch (error) {
    pending.remove();
    append(error?.userMessage || 'Could not get a reply. Please try sending your message again.', 'error');
  } finally {
    status.textContent = '';
    busy = false;
    send.disabled = false;
    actions.forEach((button) => { button.disabled = false; });
  }
}

composer.addEventListener('submit', (event) => {
  event.preventDefault();
  const message = input.value.trim();
  if (!message || busy) return;
  input.value = '';
  input.focus();
  void reply(message);
});
actions.forEach((button) => button.addEventListener('click', () => void reply(button.dataset.message)));
