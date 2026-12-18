// Staff console for Live Chat, shown in the existing admin panel (area "livechat", permission "livechat").
// Staff are counted "online" only while this panel is open and visible (heartbeat every 20 s, 60 s lease).
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (v === false || v == null) continue; if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else n.setAttribute(k, v === true ? '' : v); }
  for (const kid of kids) if (kid != null && kid !== false) n.append(kid);
  return n;
};
const newId = () => crypto.randomUUID().replace(/-/g, '');
const ENDED = {closed_by_staff: 'Closed by staff', closed_by_customer: 'Customer ended the chat', abandoned: 'Customer left', staff_unavailable: 'No staff were online', no_response: 'Timed out waiting', idle: 'Ended after inactivity'};

export function startHeartbeat(request, allowed) {
  let busy = false;
  const beat = async () => { if (busy || document.hidden || !allowed()) return; busy = true; try { await request('/api/admin/livechat/heartbeat', {method: 'POST', body: {}}); } catch { /* offline: lease simply expires */ } finally { busy = false; } };
  beat(); setInterval(beat, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) beat(); });
}

export function mountConsole(root, initial, {request, user}) {
  if (!root) return;
  let list = initial, openId = '', last = 0, polling = false, pendingId = '', current = null;
  const head = el('p', {class: 'help', id: 'lcc-summary'});
  const queue = el('div', {class: 'lcc-queue', id: 'lcc-queue'});
  const pane = el('section', {class: 'card lcc-pane', id: 'lcc-pane', 'aria-label': 'Conversation'});
  root.replaceChildren(el('div', {class: 'lcc'}, el('section', {class: 'card lcc-list'}, el('h2', {text: 'Chats'}), head, queue), pane));
  const say = (t, err) => { const n = $('#lcc-note', pane); if (n) { n.textContent = t || ''; n.hidden = !t; n.classList.toggle('error', !!err); } };

  function paintList() {
    $('#lcc-summary').textContent = `${list.open} of ${list.capacity} rooms in use · ${list.waiting} waiting · You are shown online while this panel is open.`;
    queue.replaceChildren(...(list.rooms.length ? list.rooms.map(r => {
      const b = el('button', {type: 'button', class: 'lcc-room' + (r.id === openId ? ' is-open' : ''), 'data-room': r.id, 'aria-current': r.id === openId ? 'true' : 'false'},
        el('span', {class: 'lcc-slot', text: 'Room ' + r.slot}), el('strong', {text: r.customer}),
        el('span', {class: 'lcc-badge ' + (r.status === 'waiting' ? 'wait' : r.mine ? 'mine' : 'other'), text: r.status === 'waiting' ? 'Waiting' : r.mine ? 'Yours' : 'Claimed'}),
        el('span', {class: 'lcc-preview', text: r.preview || '—'}));
      b.addEventListener('click', () => open(r.id));
      return b;
    }) : [el('div', {class: 'empty', text: 'No open chats. New customers will appear here.'})]));
  }
  async function refreshList() {
    try { list = await request('/api/admin/livechat'); paintList(); } catch (e) { $('#lcc-summary').textContent = e.message; }
  }
  function paintPane(d) {
    current = d.room;
    const ended = d.room.status === 'closed', mine = d.room.mine || user?.owner;
    pane.replaceChildren(
      el('div', {class: 'lcc-head'}, el('h2', {text: d.room.customer}), el('span', {class: 'lcc-badge ' + (ended ? 'other' : d.room.status === 'waiting' ? 'wait' : 'mine'), text: ended ? (ENDED[d.room.close_reason] || 'Closed') : d.room.status === 'waiting' ? 'Waiting' : d.room.mine ? 'You are handling this chat' : 'Claimed by another staff member'})),
      el('div', {class: 'lcc-actions'},
        d.room.status === 'waiting' ? el('button', {type: 'button', class: 'primary', 'data-a': 'claim', text: 'Claim chat'}) : null,
        d.room.status === 'active' && user?.owner && !d.room.mine ? el('button', {type: 'button', class: 'secondary', 'data-a': 'takeover', text: 'Take over'}) : null,
        !ended && d.room.status === 'active' && mine ? el('button', {type: 'button', class: 'secondary', 'data-a': 'release', text: 'Release to queue'}) : null,
        !ended && (mine || d.room.status === 'waiting') ? el('button', {type: 'button', class: 'secondary danger', 'data-a': 'close', text: 'Close chat'}) : null),
      el('div', {class: 'message', id: 'lcc-note', hidden: true}),
      el('div', {class: 'lc-messages lcc-messages', id: 'lcc-messages', role: 'log', 'aria-live': 'polite'}),
      ended || d.room.status !== 'active' || !mine ? el('p', {class: 'help', text: ended ? 'This chat is closed.' : d.room.status === 'waiting' ? 'Claim this chat to reply. The customer sees only “Support”, never your name.' : ''}) :
        el('form', {class: 'lc-composer', id: 'lcc-composer'}, el('textarea', {id: 'lcc-input', maxlength: '1000', rows: '2', 'aria-label': 'Reply', placeholder: 'Type a reply'}), el('button', {type: 'submit', class: 'primary', text: 'Send'})));
    pane.onclick = actions;
    const f = $('#lcc-composer', pane); if (f) f.addEventListener('submit', send);
    last = 0; addMessages(d.messages);
  }
  function addMessages(msgs) {
    const box = $('#lcc-messages', pane); if (!box) return;
    const stick = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    for (const m of msgs) {
      if (m.id <= last) continue; last = m.id;
      const staff = m.sender === 'staff';
      box.append(el('div', {class: 'lc-msg ' + (staff ? 'me' : 'them')}, el('span', {class: 'lc-who', text: staff ? 'Support' : current?.customer || 'Customer'}), el('p', {text: m.body}), el('time', {datetime: new Date(m.created_at * 1000).toISOString(), text: new Date(m.created_at * 1000).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})})));
    }
    if (stick) box.scrollTop = box.scrollHeight;
  }
  async function open(id) {
    openId = id; paintList();
    try { paintPane(await request(`/api/admin/livechat/rooms/${id}`)); pane.scrollIntoView({block: 'nearest', behavior: 'smooth'}); }
    catch (e) { pane.replaceChildren(el('p', {class: 'message error', role: 'alert', text: e.message})); openId = ''; }
  }
  async function actions(e) {
    const b = e.target.closest('[data-a]'); if (!b || !openId) return;
    b.disabled = true;
    try {
      const a = b.dataset.a;
      if (a === 'close' && !confirm('Close this chat? This frees the room for another customer.')) { b.disabled = false; return; }
      await request(`/api/admin/livechat/rooms/${openId}/${a === 'takeover' ? 'claim' : a}`, {method: 'POST', body: a === 'takeover' ? {takeover: true} : {}});
      await Promise.all([refreshList(), open(openId)]);
    } catch (err) { say(err.message, true); b.disabled = false; await refreshList(); }
  }
  async function send(e) {
    e.preventDefault();
    const input = $('#lcc-input', pane), btn = e.submitter || $('button', e.currentTarget), body = input.value.trim(); if (!body) return;
    pendingId = pendingId || newId(); btn.disabled = true;
    try { const r = await request(`/api/admin/livechat/rooms/${openId}/messages`, {method: 'POST', body: {body, client_id: pendingId}}); pendingId = ''; input.value = ''; addMessages([r.message]); say(''); }
    catch (err) { say(err.message + ' Tap Send to retry.', true); }
    finally { btn.disabled = false; input.focus(); }
  }
  async function tick() {
    if (!root.isConnected || !$('.lcc', root)) return; // admin moved to another area: stop polling
    if (!document.hidden && !polling) {
      polling = true;
      try {
        await refreshList();
        if (openId && $('#lcc-messages', pane)) { const d = await request(`/api/admin/livechat/rooms/${openId}?after=${last}`); const was = current?.status; current = d.room; addMessages(d.messages); if (was !== d.room.status) await open(openId); }
      } catch { /* keep the last view; the next tick retries */ } finally { polling = false; }
    }
    setTimeout(tick, 3000);
  }
  paintList();
  pane.replaceChildren(el('p', {class: 'help', text: 'Select a chat to read it. Waiting chats can be claimed by any Live Chat staff member.'}));
  setTimeout(tick, 3000);
}
