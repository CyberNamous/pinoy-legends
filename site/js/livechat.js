// Customer-side Live Chat: availability card, support-report fallback and the per-conversation chat window.
// Styling lives in /css/livechat.css. All user text is written with textContent (never innerHTML).
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (v === false || v == null) continue; if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else n.setAttribute(k, v === true ? '' : v); }
  for (const kid of kids) if (kid != null && kid !== false) n.append(kid);
  return n;
};
const newId = () => crypto.randomUUID().replace(/-/g, '');
const STATES = {
  available: {label: 'Support Available', copy: 'Chat with our support team in real time. Each conversation is private.'},
  full: {label: 'Live Chat Full', copy: 'All available live support rooms are currently occupied. You can still submit your concern, and it will be forwarded to our support inbox for review. Your request will not be lost.'},
  unavailable: {label: 'Support Currently Unavailable', copy: 'Our support team is currently unavailable. You can still submit your concern through a support report, and it will be forwarded to our inbox for review.'}
};
const ENDED = {
  closed_by_staff: 'This chat was ended by the support team.',
  closed_by_customer: 'You ended this chat.',
  abandoned: 'This chat ended because you were away for a while.',
  staff_unavailable: 'Support became unavailable before someone could join. You can submit a support report instead.',
  no_response: 'No one was able to join in time. You can submit a support report instead.',
  idle: 'This chat ended after a long period of inactivity.'
};

let api, getUser, card, win, status = {state: null, signed_in: false, room: null};
let chat = {room: null, last: 0, timer: 0, polling: false, pendingId: '', trigger: null, ended: false, size: 'normal'};
let statusTimer = 0, turnstileId, turnstileToken = '';

export function mountLiveChat(container, helpers) {
  api = helpers.request; getUser = helpers.getUser; card = container;
  card.replaceChildren(
    el('p', {class: 'eyebrow', text: 'Live Chat'}),
    el('h2', {text: 'Chat with Support'}),
    el('p', {class: 'lc-pill', id: 'lc-pill', 'data-state': 'loading'}, el('span', {class: 'lc-dot', 'aria-hidden': 'true'}), el('span', {id: 'lc-pill-text', text: 'Checking availability…'})),
    el('p', {id: 'lc-copy', text: ''}),
    el('div', {class: 'form-actions', id: 'lc-actions'}),
    reportForm()
  );
  paintCard();
  loadStatus();
  clearInterval(statusTimer);
  statusTimer = setInterval(() => { if (!document.hidden && card.isConnected) loadStatus(); }, 15000);
  if (!mountLiveChat.bound) { mountLiveChat.bound = true; document.addEventListener('visibilitychange', () => { if (!document.hidden && card?.isConnected) loadStatus(); }); }
}

async function loadStatus() {
  try {
    status = await api('/api/livechat/status');
    if (status.room && !chat.room) { chat.room = status.room; startPolling(); }
  } catch { status = {...status, state: status.state || 'unavailable'}; }
  paintCard();
}

function paintCard() {
  if (!card?.isConnected) return;
  const s = status.state, info = STATES[s];
  $('#lc-pill', card).dataset.state = s || 'loading';
  $('#lc-pill-text', card).textContent = info ? info.label : 'Checking availability…';
  $('#lc-copy', card).textContent = info ? info.copy : '';
  const actions = $('#lc-actions', card); actions.replaceChildren();
  const open = !!chat.room && !chat.ended;
  if (open) actions.append(el('button', {type: 'button', class: 'primary', 'data-lc-open': ''}, 'Resume Live Chat'));
  else if (s === 'available') actions.append(status.signed_in ? el('button', {type: 'button', class: 'primary', 'data-lc-open': ''}, 'Start Live Chat') : el('a', {class: 'button', href: '/login', text: 'Log in to start Live Chat'}));
  if (!open && (s === 'full' || s === 'unavailable')) actions.append(status.signed_in ? el('button', {type: 'button', class: 'primary', 'data-lc-report': ''}, 'Submit a Support Report') : el('a', {class: 'button', href: '/login', text: 'Log in to submit a support report'}));
  actions.querySelectorAll('[data-lc-open]').forEach(b => b.addEventListener('click', () => openWindow(b)));
  actions.querySelectorAll('[data-lc-report]').forEach(b => b.addEventListener('click', () => showReport(true)));
}

// ---------- support report (fallback) ----------
function reportForm() {
  const f = el('form', {id: 'lc-report', class: 'lc-report', hidden: true, novalidate: true});
  f.append(
    el('h3', {text: 'Support report'}),
    el('p', {class: 'help', text: 'Tell us what you need help with. It goes to the support inbox and a team member will review it.'}),
    el('label', {for: 'lc-report-message', text: 'Your concern'}),
    el('textarea', {id: 'lc-report-message', name: 'message', maxlength: '5000', required: true, placeholder: 'Describe your concern'}),
    el('label', {for: 'lc-report-name', text: 'Discord name (optional)'}),
    el('input', {id: 'lc-report-name', name: 'discord_name', maxlength: '100', autocomplete: 'off'}),
    el('div', {class: 'hp', 'aria-hidden': 'true'}, el('label', {for: 'lc-report-website', text: 'Leave this blank'}), el('input', {id: 'lc-report-website', name: 'website', tabindex: '-1', autocomplete: 'off'})),
    el('div', {class: 'turnstile-slot', id: 'lc-report-turnstile'}),
    el('p', {class: 'help', text: 'Your report is linked to your account through a private reference number.'}),
    el('div', {class: 'message', id: 'lc-report-notice', role: 'status'}),
    el('div', {class: 'form-actions'}, el('button', {type: 'submit', class: 'primary', text: 'Send report'}), el('button', {type: 'button', class: 'secondary', 'data-lc-report-cancel': '', text: 'Cancel'}))
  );
  f.addEventListener('submit', sendReport);
  f.querySelector('[data-lc-report-cancel]').addEventListener('click', () => showReport(false));
  return f;
}
export function showReport(show, prefill) {
  const f = $('#lc-report', card); if (!f) return;
  f.hidden = !show;
  if (!show) return;
  const m = $('#lc-report-message', f); if (prefill && !m.value) m.value = prefill;
  const n = $('#lc-report-name', f), u = getUser(); if (u && !n.value) n.value = u.username || '';
  setupTurnstile();
  f.scrollIntoView({block: 'nearest', behavior: 'smooth'}); m.focus({preventScroll: true});
}
async function setupTurnstile() {
  try {
    if (turnstileId !== undefined && window.turnstile) return;
    const {sitekey} = await api('/api/turnstile'); if (!sitekey) return;
    const render = () => { if (!$('#lc-report-turnstile') || turnstileId !== undefined) return; turnstileId = window.turnstile.render('#lc-report-turnstile', {sitekey, action: 'support-report', size: 'flexible', callback: t => { turnstileToken = t; }, 'expired-callback': () => { turnstileToken = ''; }}); };
    if (window.turnstile) return render();
    let s = $('#turnstile-script');
    if (!s) { s = document.createElement('script'); s.id = 'turnstile-script'; s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; document.head.append(s); }
    s.addEventListener('load', render, {once: true});
  } catch { /* the server enforces Turnstile; the submit error will explain */ }
}
async function sendReport(e) {
  e.preventDefault();
  const f = e.currentTarget, btn = $('button[type=submit]', f), out = $('#lc-report-notice', f);
  if (btn.disabled) return;
  const message = $('#lc-report-message', f).value.trim();
  if (!message) { say(out, 'Please describe your concern.', true); return; }
  btn.disabled = true; say(out, 'Sending…');
  try {
    const sent = await api('/api/livechat/report', {method: 'POST', body: {message, discord_name: $('#lc-report-name', f).value, website: $('#lc-report-website', f).value, turnstile_token: turnstileToken}});
    $('#lc-report-message', f).value = '';
    say(out, 'Thank you. Your report was saved and sent to the support inbox.' + (sent.ref ? ' Your reference number: ' + sent.ref : ''));
  } catch (err) { say(out, (err.message || 'Could not send your report.') + ' Your text is still here; please try again.', true); }
  finally { btn.disabled = false; if (window.turnstile && turnstileId !== undefined) { window.turnstile.reset(turnstileId); turnstileToken = ''; } }
}
function say(node, text, error = false) { node.textContent = text; node.classList.toggle('error', error); node.setAttribute('role', error ? 'alert' : 'status'); }

// ---------- chat window ----------
function buildWindow() {
  const msgs = el('div', {class: 'lc-messages', id: 'lc-messages', role: 'log', 'aria-live': 'polite', 'aria-label': 'Conversation'});
  const input = el('textarea', {id: 'lc-input', name: 'body', maxlength: '1000', rows: '1', placeholder: 'Type your message', 'aria-label': 'Message', enterkeyhint: 'send'});
  const form = el('form', {class: 'lc-composer', id: 'lc-composer'}, input, el('button', {type: 'submit', class: 'primary', id: 'lc-send', text: 'Send'}));
  const w = el('section', {class: 'lc-window', id: 'lc-window', role: 'dialog', 'aria-modal': 'false', 'aria-label': 'Live chat with Pinoy Legends support', 'data-size': 'normal'},
    el('header', {class: 'lc-head'},
      el('button', {type: 'button', class: 'lc-icon lc-back', 'data-act': 'close', 'aria-label': 'Close chat window'}, '←'),
      el('div', {class: 'lc-title'}, el('strong', {text: 'Support Chat'}), el('span', {id: 'lc-sub', text: ''})),
      el('button', {type: 'button', class: 'lc-icon lc-min', 'data-act': 'min', 'aria-label': 'Minimize chat'}, '–'),
      el('button', {type: 'button', class: 'lc-icon lc-max', 'data-act': 'max', 'aria-label': 'Expand chat'}, '⤢'),
      el('button', {type: 'button', class: 'lc-icon lc-x', 'data-act': 'close', 'aria-label': 'Close chat window'}, '×')),
    el('div', {class: 'lc-body'}, msgs, el('div', {class: 'lc-notice message', id: 'lc-win-notice', hidden: true}),
      el('div', {class: 'lc-footer'}, form, el('div', {class: 'lc-foot-actions'}, el('button', {type: 'button', class: 'lc-link', id: 'lc-end', 'data-act': 'end', text: 'End chat'}), el('button', {type: 'button', class: 'lc-link', id: 'lc-to-report', 'data-act': 'report', hidden: true, text: 'Submit a support report'})))));
  w.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) act(b.dataset.act, b); });
  form.addEventListener('submit', sendMessage);
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 120) + 'px'; });
  w.addEventListener('keydown', e => { if (e.key === 'Escape') closeWindow(); });
  return w;
}
function openWindow(trigger) {
  chat.trigger = trigger || null;
  if (!win) { win = buildWindow(); document.body.append(win); }
  win.hidden = false; win.dataset.size = 'normal'; chat.size = 'normal';
  document.body.classList.add('lc-open');
  renderWindow(true);
  if (chat.room) startPolling();
  setTimeout(() => $('#lc-input', win)?.focus(), 30);
}
function closeWindow() {
  if (!win) return;
  win.hidden = true; document.body.classList.remove('lc-open');
  if (chat.ended) { chat.room = null; chat.last = 0; chat.ended = false; stopPolling(); loadStatus(); }
  (chat.trigger?.isConnected ? chat.trigger : $('[data-lc-open],[data-lc-report]', card || document))?.focus?.();
}
function act(name, btn) {
  if (name === 'close') return closeWindow();
  if (name === 'min') { chat.size = chat.size === 'min' ? 'normal' : 'min'; win.dataset.size = chat.size; btn.setAttribute('aria-label', chat.size === 'min' ? 'Restore chat' : 'Minimize chat'); return; }
  if (name === 'max') { chat.size = chat.size === 'max' ? 'normal' : 'max'; win.dataset.size = chat.size; btn.setAttribute('aria-label', chat.size === 'max' ? 'Shrink chat' : 'Expand chat'); return; }
  if (name === 'report') { const draft = $('#lc-input', win).value.trim(); closeWindow(); showReport(true, draft); return; }
  if (name === 'end') {
    if (!chat.room) return closeWindow();
    if (btn.dataset.confirm !== '1') { btn.dataset.confirm = '1'; btn.textContent = 'Tap again to end chat'; setTimeout(() => { btn.dataset.confirm = ''; btn.textContent = 'End chat'; }, 4000); return; }
    btn.disabled = true;
    api(`/api/livechat/rooms/${chat.room.id}/close`, {method: 'POST', body: {}}).then(poll).catch(err => note(err.message, true)).finally(() => { btn.disabled = false; btn.dataset.confirm = ''; btn.textContent = 'End chat'; });
  }
}
function note(text, error = false) { const n = $('#lc-win-notice', win); if (!n) return; n.hidden = !text; n.textContent = text || ''; n.classList.toggle('error', error); n.setAttribute('role', error ? 'alert' : 'status'); }

function renderWindow(reset = false) {
  if (!win) return;
  const room = chat.room, ended = chat.ended || room?.status === 'closed';
  const sub = !room ? 'Describe what you need' : ended ? 'Chat ended' : room.status === 'waiting' ? 'Waiting for a support team member…' : 'Connected to support';
  $('#lc-sub', win).textContent = sub;
  $('#lc-input', win).disabled = $('#lc-send', win).disabled = !!ended;
  $('#lc-end', win).hidden = !room || ended;
  $('#lc-to-report', win).hidden = !(ended && ['staff_unavailable', 'no_response', 'idle', 'abandoned'].includes(room?.close_reason));
  if (ended) note(ENDED[room.close_reason] || 'This chat has ended.'); else if (!room) note('Please do not share passwords. A support team member will reply here.'); else note('');
  if (reset) { $('#lc-messages', win).replaceChildren(); chat.last = 0; if (room) poll(); }
}
function addMessages(list) {
  const box = $('#lc-messages', win); if (!box || !list.length) return;
  const stick = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  for (const m of list) {
    if (m.id <= chat.last) continue; chat.last = m.id;
    const mine = m.sender === 'customer';
    box.append(el('div', {class: 'lc-msg ' + (mine ? 'me' : 'them')}, el('span', {class: 'lc-who', text: mine ? 'You' : 'Support'}), el('p', {text: m.body}), el('time', {datetime: new Date(m.created_at * 1000).toISOString(), text: new Date(m.created_at * 1000).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})})));
  }
  if (stick) box.scrollTop = box.scrollHeight;
}
async function sendMessage(e) {
  e.preventDefault();
  const input = $('#lc-input', win), btn = $('#lc-send', win), body = input.value.trim();
  if (!body || btn.disabled) return;
  chat.pendingId = chat.pendingId || newId(); // same id on retry => the server never stores a duplicate
  btn.disabled = true; note('');
  try {
    let data;
    if (!chat.room) data = await api('/api/livechat/rooms', {method: 'POST', body: {body, client_id: chat.pendingId}});
    else data = await api(`/api/livechat/rooms/${chat.room.id}/messages`, {method: 'POST', body: {body, client_id: chat.pendingId}});
    chat.pendingId = ''; input.value = ''; input.style.height = 'auto';
    if (data.room) { chat.room = data.room; renderWindow(); startPolling(); addMessages(data.messages || []); loadStatus(); }
    else addMessages([data.message]);
  } catch (err) {
    if (err.status === 409 && !chat.room) { // lost the last slot, or staff went offline, while typing
      chat.pendingId = ''; const draft = body; closeWindow(); loadStatus().then(() => showReport(true, draft));
      return;
    }
    if (err.status === 409) { chat.pendingId = ''; await poll(); }
    note((err.message || 'Message not sent.') + ' Tap Send to retry.', true);
  } finally { btn.disabled = chat.ended || chat.room?.status === 'closed'; if (!btn.disabled) input.focus(); }
}

// ---------- polling ----------
function startPolling() { if (chat.timer) return; schedule(0); }
function stopPolling() { clearTimeout(chat.timer); chat.timer = 0; }
function schedule(ms) { clearTimeout(chat.timer); chat.timer = setTimeout(poll, ms); }
async function poll() {
  if (chat.polling || !chat.room) return;
  chat.polling = true;
  try {
    const d = await api(`/api/livechat/rooms/${chat.room.id}?after=${chat.last}`);
    const was = chat.room.status; chat.room = d.room;
    if (win && !win.hidden) { addMessages(d.messages); if (was !== d.room.status || d.room.status === 'closed') renderWindow(); }
    if (d.room.status === 'closed') { chat.ended = true; stopPolling(); if (!win || win.hidden) { chat.room = null; chat.ended = false; chat.last = 0; } loadStatus(); return; }
    schedule(document.hidden ? 10000 : win && !win.hidden ? 3000 : 6000);
  } catch (err) {
    if (err.status === 404 || err.status === 401) { chat.room = null; chat.ended = false; stopPolling(); loadStatus(); if (win && !win.hidden) { note('Your chat session is no longer available.', true); } return; }
    schedule(8000); // transient network problem: keep the room, retry
  } finally { chat.polling = false; }
}
