const $ = (selector) => document.querySelector(selector);
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const catalog = {
  rag: ['Retrieval & RAG', 'Give your models the right knowledge, at the right time.', '⌘'],
  agents: ['AI agents', 'From answering questions to taking thoughtful action.', '⌁'],
  chatbots: ['Conversational AI', 'Build chatbots that remember, respond, and connect.', '◫'],
  prompting: ['Prompt engineering', 'Turn clear instructions into better model responses.', '>_'],
  transformers: ['Transformers', 'Understand the architecture behind modern language models.', '⋈'],
  'fine-tuning': ['Fine-tuning', 'Adapt a model to your own tasks and domain.', '⊕'],
  'tool-use': ['Tool use', 'Connect language models to tools and the outside world.', '⚒'],
  'llms-from-scratch': ['LLMs from scratch', 'Get under the hood and understand how LLMs are built.', '{ }'],
  genai: ['Generative AI', 'Get comfortable with the building blocks of generative AI.', '✧'],
  systems: ['AI systems', 'Bring models, data, and evaluation together.', '▦'],
};
let state;
let busy = false;
let currentView = 'overview';
let transcript = [];
try { transcript = JSON.parse(sessionStorage.getItem('ai-tutor.web-chat') || '[]'); if (!Array.isArray(transcript)) transcript = []; } catch { transcript = []; }
function saveChat() { try { sessionStorage.setItem('ai-tutor.web-chat', JSON.stringify(transcript.slice(-40))); } catch {} }

function view(name) {
  currentView = name;
  for (const item of ['overview', 'path', 'tutor']) $('#' + item + '-view').hidden = item !== name;
  document.querySelectorAll('.nav-button').forEach((button) => {
    button.classList.toggle('active', button.dataset.view === name);
    if (button.dataset.view === name) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  $('#page-label').textContent = { overview: 'Overview', path: 'Learning path', tutor: 'Ask your tutor' }[name];
  const heading = $('#' + name + '-view h1');
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function focusActivity() {
  const activity = $('#active-activity');
  activity.tabIndex = -1;
  activity.focus({ preventScroll: true });
  activity.scrollIntoView({ block: 'start', behavior: 'instant' });
}

function focusReply(bubble) {
  if (!bubble) return;
  const messages = $('#messages');
  bubble.tabIndex = -1;
  bubble.focus({ preventScroll: true });
  // A long lesson should open at its introduction, not its final citations.
  messages.scrollTo({ top: messages.scrollTop + bubble.getBoundingClientRect().top - messages.getBoundingClientRect().top - 16, behavior: 'instant' });
  messages.scrollIntoView({ block: 'start', behavior: 'instant' });
}

function showJourney() {
  view('path');
  const heading = $('.journey-section h2');
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  heading.scrollIntoView({ block: 'start', behavior: 'instant' });
}

// Both affordances on the rank card lead directly to the level journey.
$('.rank-card > .text-button').dataset.journey = '';
const journeyArrow = document.createElement('button');
journeyArrow.className = 'journey-shortcut';
journeyArrow.dataset.journey = '';
journeyArrow.setAttribute('aria-label', 'See your 15-level journey');
journeyArrow.textContent = '↗';
$('.rank-card .card-topline > span:last-child').replaceWith(journeyArrow);

function topicCard(slug, index) {
  const [title, description, symbol] = catalog[slug];
  return `<article class="topic-card"><div class="topic-topline"><span class="topic-icon" aria-hidden="true">${escape(symbol)}</span><span class="topic-number">${String(index + 1).padStart(2, '0')} / EXPLORE</span></div><h3>${title}</h3><p>${description}</p><div class="topic-actions"><button data-message="learn ${slug}" aria-label="Learn ${title}">Learn topic ↗</button><button data-message="quiz ${slug}" aria-label="Quiz on ${title}">Take a quiz</button></div></article>`;
}
$('#featured-topics').innerHTML = ['rag', 'agents', 'chatbots'].map(topicCard).join('');
$('#all-topics').innerHTML = Object.keys(catalog).map(topicCard).join('');
$('#studio-topic').innerHTML = Object.entries(catalog).map(([slug, [title]]) => `<option value="${slug}">${title}</option>`).join('');
$('#today-label').textContent = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'short', day: 'numeric' }).format(new Date());

function render(data, { preserveFeedback = true } = {}) {
  const activity = $('#active-activity');
  const sameQuiz = preserveFeedback && data.quiz && JSON.stringify(data.quiz) === JSON.stringify(state?.quiz);
  const feedback = sameQuiz && activity.querySelector('.quiz-feedback');
  const review = sameQuiz && activity.querySelector('.quiz-review');
  state = data;
  const { profile: p, score, lesson, quiz } = data;
  $('#connection-error').hidden = true;
  $('#stat-xp').textContent = p.xp.toLocaleString();
  $('#stat-streak').textContent = p.streak;
  $('#stat-streak').nextElementSibling.textContent = p.streak === 1 ? 'day' : 'days';
  $('#header-streak').textContent = p.streak;
  $('#stat-quizzes').textContent = score.completed;
  $('#sidebar-rank').textContent = `${p.rank} · Level ${p.level}`;
  $('#rank-level').textContent = `LEVEL ${p.level} OF ${p.levels.length}`;
  $('#rank-name').textContent = p.rank;
  $('#rank-caption').textContent = p.level === 1 ? 'Every expert was once a beginner.' : 'Look at you, making progress.';
  const total = p.nextLevelXp === null ? 1 : p.nextLevelXp - p.levelXp;
  const earned = p.nextLevelXp === null ? 1 : p.xp - p.levelXp;
  $('#level-progress').max = total;
  $('#level-progress').value = earned;
  $('#level-progress-label').textContent = p.nextLevelXp === null ? `${p.xp} total XP` : `${earned} / ${total} XP`;
  $('#level-percent').textContent = `${Math.round(earned / total * 100)}%`;
  $('#next-rank').textContent = p.nextLevelXp === null ? 'Black Diamond. Keep the curiosity alive.' : `${p.nextLevelXp - p.xp} XP to ${p.nextRank}`;
  $('#connection-button').textContent = data.linked ? 'WhatsApp connected ✓' : 'Connect WhatsApp ↗';
  $('#daily-reset').textContent = 'Resets at midnight · ' + p.timeZone;
  $('#daily-tasks').innerHTML = p.tasks.map((task) => `<button class="task-row ${task.count === task.target ? 'done' : ''}" data-task="${task.key}" aria-label="${escape(task.label)}, ${task.count} of ${task.target}, ${task.xp} XP reward"><span class="task-check">${task.count === task.target ? '✓' : ''}</span><span class="task-info"><strong>${escape(task.label)}</strong><small>${task.count} / ${task.target} completed</small><progress max="${task.target}" value="${task.count}" aria-label="${escape(task.label)}"></progress></span><span class="task-xp">+${task.xp} XP</span></button>`).join('');
  $('#all-levels').innerHTML = p.levels.map((level, i) => `<article class="level-item ${i + 1 === p.level ? 'current' : i + 1 < p.level ? 'earned' : ''}"${i + 1 === p.level ? ' aria-current="step"' : ''}><span>LEVEL ${i + 1}${i + 1 === p.level ? ' · YOU ARE HERE' : ''}</span><h3>${escape(level.name)}</h3><p>${level.xp.toLocaleString()} XP${i + 1 < p.level ? ' · Reached' : ''}</p></article>`).join('');
  const topic = quiz?.topic ?? lesson?.topic;
  if (topic) {
    $('#hero-title').textContent = quiz ? 'Your next challenge is waiting.' : 'Your next “aha” is waiting.';
    $('#hero-description').textContent = `${catalog[topic]?.[0] ?? topic} · ${quiz ? `Question ${quiz.at + 1} of ${quiz.total}` : 'Your lesson is ready to continue.'}`;
    $('#continue-button').textContent = 'Continue learning ↗';
    $('#hero-footnote').textContent = 'Right where you left off.';
    $('#studio-topic').value = topic;
  } else {
    $('#hero-title').innerHTML = 'Big ideas start<br>with small lessons.';
    $('#hero-description').innerHTML = 'Explore retrieval-augmented generation.<br>Learn the concept. Put it into practice.';
    $('#continue-button').textContent = 'Start learning ↗';
    $('#hero-footnote').textContent = 'A short lesson. A 3-question challenge.';
  }
  if (quiz) {
    activity.innerHTML = `<p class="eyebrow">YOUR ACTIVE CHALLENGE</p><h2>${escape(catalog[quiz.topic]?.[0] ?? quiz.topic)}</h2><p>Question ${quiz.at + 1} of ${quiz.total}</p><progress value="${quiz.at}" max="${quiz.total}" aria-label="Quiz progress"></progress><p class="question">${escape(quiz.question)}</p><div class="quiz-options">${quiz.options.map((option, i) => `<button class="quiz-option" data-message="${'ABCD'[i]}" ${busy ? 'disabled' : ''}><b>${'ABCD'[i]}</b><span>${escape(option)}</span></button>`).join('')}</div>`;
  } else if (lesson) {
    activity.innerHTML = `<p class="eyebrow">YOUR CURRENT LESSON</p><h2>${escape(catalog[lesson.topic]?.[0] ?? lesson.topic)}</h2><p>Read the lesson in your conversation. When you’re ready, put your understanding to the test.</p><button class="button dark" data-message="ready" ${busy ? 'disabled' : ''}>I’m ready for the quiz →</button><button class="text-button" id="show-lesson">Show lesson again ↗</button>`;
  } else {
    activity.innerHTML = '<p class="eyebrow">A FRESH PERSPECTIVE</p><h2>Curiosity looks good on you.</h2><p>Choose a lesson below or ask a question. Your XP and daily challenges update as you go.</p>';
  }
  if (feedback && review) activity.prepend(feedback, review);
}

function append(text, kind = '', remember = true) {
  const bubble = document.createElement('article');
  bubble.className = 'bubble ' + kind;
  const label = document.createElement('span');
  label.className = 'bubble-label';
  label.textContent = kind === 'mine' ? 'YOU' : kind === 'error' ? 'LET’S TRY THAT AGAIN' : 'AI TUTOR';
  bubble.append(label);
  if (kind) bubble.append(document.createTextNode(text));
  else for (const part of text.split(/(https:\/\/github\.com\/[^\s]+|\*[^*\n]+\*)/g)) {
    if (part.startsWith('https://github.com/')) {
      const link = document.createElement('a'); link.href = part; link.textContent = 'Explore source ↗'; link.title = part; link.target = '_blank'; link.rel = 'noopener noreferrer'; bubble.append(link);
    } else if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      const strong = document.createElement('strong'); strong.textContent = part.slice(1, -1); bubble.append(strong);
    } else bubble.append(document.createTextNode(part));
  }
  $('#messages').append(bubble);
  $('#messages').scrollTop = $('#messages').scrollHeight;
  if (remember && kind !== 'pending') { transcript.push({ text, kind }); transcript = transcript.slice(-40); saveChat(); }
  return bubble;
}

async function api(path, body) {
  const response = await fetch('./api/web/' + path, { method: body ? 'POST' : 'GET', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(90_000) });
  const data = await response.json();
  if (response.status === 409 && data.profile) render(data);
  if (!response.ok) throw new Error(data.error || 'The tutor could not connect. Try again.');
  return data;
}

function setBusy(value) {
  busy = value;
  document.querySelectorAll('[data-message], #send, #studio-learn, #studio-quiz, #continue-button, #refresh-session, [data-connect]').forEach((button) => { button.disabled = value; });
  $('#tutor-status').textContent = value ? 'Finding a little clarity for you…' : 'Here for your next “aha” moment.';
  $('#request-status').textContent = value ? 'Your tutor is replying.' : '';
}

async function send(message) {
  if (busy || !message.trim()) return;
  const answeringQuiz = state?.quiz && /^[a-d]$/i.test(message.trim());
  if (currentView !== 'tutor') view('tutor');
  setBusy(true);
  append(message, 'mine');
  const pending = append('Connecting the dots…', 'pending', false);
  try {
    const data = await api('message', { message, expectedRevision: state?.revision ?? null });
    pending.remove();
    const replies = data.replies.map((reply) => append(reply));
    const showQuiz = data.quiz && (answeringQuiz || /^(?:quiz(?:\s|$)|ready$)/i.test(message.trim()) || JSON.stringify(data.quiz) !== JSON.stringify(state?.quiz));
    render(data);
    if (data.quiz && answeringQuiz && replies.length > 1) {
      const feedback = document.createElement('p');
      feedback.className = 'quiz-feedback';
      feedback.textContent = data.replies[0].split('\n')[0].replace(/\*/g, '');
      const review = document.createElement('button');
      review.className = 'text-button quiz-review';
      review.textContent = 'Review answer explanation ↑';
      review.addEventListener('click', () => focusReply(replies[0]));
      $('#active-activity').prepend(feedback, review);
    }
    // Let layout settle before moving focus; scroll anchoring must not pull the
    // question above the viewport as the conversation and card change height.
    await new Promise(requestAnimationFrame);
    if (showQuiz) focusActivity();
    else focusReply(replies[0]);
  } catch (error) {
    pending.remove();
    append(error.message || 'Could not connect. Please try your message again.', 'error');
    $('#message').value = message;
  } finally { setBusy(false); }
}

async function refresh(restore = false) {
  try {
    const data = await api('session'); render(data);
    if (restore && !transcript.length && data.lesson?.text) append('*Your current lesson*\n\n' + data.lesson.text);
  } catch (error) {
    $('#connection-error').textContent = 'Could not load your progress. Select Refresh in the tutor to reconnect. ' + error.message;
    $('#connection-error').hidden = false;
  }
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  if (button.hasAttribute('data-journey')) showJourney();
  else if (button.dataset.view) view(button.dataset.view);
  if (button.dataset.message) void send(button.dataset.message);
  if (button.hasAttribute('data-connect')) { $('#connect-status').textContent = ''; $('#connect-dialog').showModal(); }
  if (button.dataset.task) {
    if (button.dataset.task === 'questions') { view('tutor'); $('#message').focus(); }
    else if (state?.quiz) view('tutor');
    else if (state?.lesson) {
      if (button.dataset.task === 'lessons') view('tutor');
      else void send('ready');
    }
    else void send(button.dataset.task === 'lessons' ? 'learn rag' : 'quiz rag');
  }
  if (button.id === 'show-lesson' && state?.lesson) focusReply(append('*Your current lesson*\n\n' + state.lesson.text));
});
$('#continue-button').addEventListener('click', () => {
  if (state?.lesson || state?.quiz) {
    view('tutor');
    if (state.quiz) focusActivity();
    else focusReply(append('*Your current lesson*\n\n' + state.lesson.text, '', false));
  } else void send('learn rag');
});
$('#studio-learn').addEventListener('click', () => void send('learn ' + $('#studio-topic').value));
$('#studio-quiz').addEventListener('click', () => void send('quiz ' + $('#studio-topic').value));
$('#refresh-session').addEventListener('click', () => void refresh());
$('#composer').addEventListener('submit', (event) => {
  event.preventDefault();
  const message = $('#message').value.trim();
  if (busy || !message) return;
  $('#message').value = '';
  void send(message);
});
$('#message').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); $('#composer').requestSubmit(); }
});
$('#close-connect').addEventListener('click', () => $('#connect-dialog').close());
$('#connect-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('#connect-submit').disabled = true;
  $('#connect-status').textContent = 'Connecting your learning…';
  try {
    const data = await api('link', { code: $('#connect-code').value });
    transcript = []; saveChat();
    $('#messages').replaceChildren();
    append('Your WhatsApp learning is connected. Your XP, streak, and active lesson or quiz are now shared.');
    if (data.lesson?.text) append('*Your current lesson*\n\n' + data.lesson.text);
    render(data, { preserveFeedback: false }); $('#connect-code').value = ''; $('#connect-dialog').close(); view('tutor');
  } catch (error) { $('#connect-status').textContent = error.message; }
  finally { $('#connect-submit').disabled = false; }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && !busy && state) void refresh(); });
for (const item of transcript) if (typeof item.text === 'string' && ['', 'mine', 'error'].includes(item.kind)) append(item.text, item.kind, false);
await refresh(true);
