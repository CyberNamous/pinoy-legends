// Live Chat: public status, customer rooms, staff console API, support-report fallback.
// Storage: D1 only (database/livechat.sql). Capacity is guaranteed by chat_rooms.slot (UNIQUE, 1..10).
import {body, checkOrigin, fail, identity, json, rate, requireArea} from './auth.js';
import {text} from './api.js';
import {makeRef, SENDER_LINK_DAYS} from './members.js';

export const MAX_ROOMS = 10;
export const PRESENCE_TTL = 60;        // seconds a heartbeat keeps staff "online"
const ASSIGNEE_GRACE = 180;            // assignee silent this long -> room goes back to waiting
const CUSTOMER_GRACE = 90;             // waiting customer stopped polling this long -> abandoned
const NO_STAFF_GRACE = 120;            // waiting with no staff online this long -> closed
const MAX_WAIT = 900;                  // waiting this long with nobody claiming -> closed
const IDLE_ACTIVE = 1800;              // active room with no messages this long -> closed
const RETENTION = 7 * 86400;           // closed rooms and messages are purged after this
const MAX_MESSAGE = 1000;
const ROOM_ID = /^[0-9a-f-]{36}$/;
const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/;
const nowSec = () => Math.floor(Date.now() / 1000);

export const eligible = user => !!user && (user.owner || (user.admin && user.permissions?.livechat === true));

// ---- presence & capacity -------------------------------------------------------------------
// Online = fresh heartbeat + session still valid + still eligible (Owner, or non-suspended admin with livechat).
async function staffOnline(env, now = nowSec()) {
  const row = await env.DB.prepare(
    `SELECT count(*) n FROM staff_presence p JOIN sessions s ON s.id=p.session_id AND s.expires_at>?
     WHERE p.last_seen>=? AND (p.user_id=? OR EXISTS(SELECT 1 FROM admins a WHERE a.discord_id=p.user_id AND a.suspended=0 AND json_extract(a.permissions,'$.livechat')=1))`
  ).bind(now, now - PRESENCE_TTL, env.OWNER_DISCORD_ID || '').first();
  return row.n;
}
async function openRooms(env) {
  return (await env.DB.prepare('SELECT count(*) n FROM chat_rooms WHERE slot IS NOT NULL').first()).n;
}
async function availability(env, now = nowSec()) {
  if (!(await staffOnline(env, now))) return 'unavailable';
  return (await openRooms(env)) >= MAX_ROOMS ? 'full' : 'available';
}

const CLOSE = "status='closed',slot=NULL,closed_at=?,closed_by='system',close_reason=?";
let lastSweep = 0;
// Releases slots that would otherwise leak. Cheap; runs lazily from the endpoints below.
export async function sweep(env, force = false) {
  const now = nowSec();
  if (!force && now - lastSweep < 5) return;
  lastSweep = now;
  const online = await staffOnline(env, now);
  const stmts = [
    env.DB.prepare("UPDATE chat_rooms SET status='waiting',assigned_to=NULL,waiting_since=? WHERE status='active' AND (assigned_to IS NULL OR assigned_to NOT IN (SELECT user_id FROM staff_presence WHERE last_seen>=?))").bind(now, now - ASSIGNEE_GRACE),
    env.DB.prepare(`UPDATE chat_rooms SET ${CLOSE} WHERE status='waiting' AND customer_seen<?`).bind(now, 'abandoned', now - CUSTOMER_GRACE),
    env.DB.prepare(`UPDATE chat_rooms SET ${CLOSE} WHERE status='waiting' AND waiting_since<?`).bind(now, 'no_response', now - MAX_WAIT),
    env.DB.prepare(`UPDATE chat_rooms SET ${CLOSE} WHERE status='active' AND last_activity<?`).bind(now, 'idle', now - IDLE_ACTIVE),
    env.DB.prepare("DELETE FROM chat_messages WHERE room_id IN (SELECT id FROM chat_rooms WHERE status='closed' AND closed_at<?)").bind(now - RETENTION),
    env.DB.prepare("DELETE FROM chat_rooms WHERE status='closed' AND closed_at<?").bind(now - RETENTION)
  ];
  if (!online) stmts.splice(1, 0, env.DB.prepare(`UPDATE chat_rooms SET ${CLOSE} WHERE status='waiting' AND waiting_since<?`).bind(now, 'staff_unavailable', now - NO_STAFF_GRACE));
  await env.DB.batch(stmts);
}

// ---- helpers --------------------------------------------------------------------------------
const publicRoom = r => ({id: r.id, status: r.status, close_reason: r.close_reason || null, created_at: r.created_at});
async function messagesAfter(env, roomId, after) {
  const a = Math.max(0, Math.min(2 ** 31, parseInt(after || '0', 10) || 0));
  const rows = await env.DB.prepare('SELECT id,sender,body,created_at FROM chat_messages WHERE room_id=? AND id>? ORDER BY id LIMIT 200').bind(roomId, a).all();
  return rows.results; // staff_id is never selected for customers
}
function messageText(b) {
  const msg = text(b.body, MAX_MESSAGE, true);
  const clientId = typeof b.client_id === 'string' ? b.client_id : '';
  if (!CLIENT_ID.test(clientId)) fail(400, 'Missing message id. Please reload the page.');
  return {msg, clientId};
}
function audit(env, user, action, item) {
  return env.DB.prepare('INSERT INTO audit_log(discord_id,action,area,item) VALUES(?,?,?,?)').bind(user.owner ? 'owner' : user.discord_id, action, 'livechat', String(item).slice(0, 160));
}
async function insertMessage(env, roomId, sender, staffId, msg, clientId, guardSql, guardArgs, now) {
  const res = await env.DB.prepare(
    `INSERT OR IGNORE INTO chat_messages(room_id,sender,staff_id,body,client_id,created_at)
     SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM chat_rooms WHERE id=? AND ${guardSql})`
  ).bind(roomId, sender, staffId, msg, clientId, now, roomId, ...guardArgs).run();
  const row = await env.DB.prepare('SELECT id,sender,body,created_at FROM chat_messages WHERE room_id=? AND client_id=?').bind(roomId, clientId).first();
  if (!row) fail(409, 'This chat is no longer open.');
  if (res.meta.changes) await env.DB.prepare('UPDATE chat_rooms SET last_activity=? WHERE id=?').bind(now, roomId).run();
  return row; // a duplicate submission returns the original message
}

// ---- customer side ----------------------------------------------------------------------------
const SLOTS = '(SELECT 1 n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9 UNION ALL SELECT 10)';

async function createRoom(request, env, user) {
  await rate(request, env, 'lcroom', 6, 600);
  const b = await body(request);
  const {msg, clientId} = messageText(b);
  await sweep(env, true);
  const existing = await env.DB.prepare('SELECT * FROM chat_rooms WHERE user_id=? AND slot IS NOT NULL').bind(user.discord_id).first();
  if (existing) return json({room: publicRoom(existing), messages: await messagesAfter(env, existing.id, 0), resumed: true});
  const state = await availability(env);
  if (state !== 'available') return json({error: state === 'full' ? 'Live Chat is currently full.' : 'Live Chat is currently unavailable.', state}, 409);
  const id = crypto.randomUUID(), now = nowSec();
  try {
    const res = await env.DB.batch([
      env.DB.prepare(`INSERT INTO chat_rooms(id,user_id,status,slot,created_at,last_activity,customer_seen,waiting_since)
        SELECT ?,?,'waiting',n,?,?,?,? FROM (SELECT n FROM ${SLOTS} WHERE n NOT IN (SELECT slot FROM chat_rooms WHERE slot IS NOT NULL) ORDER BY n LIMIT 1)`).bind(id, user.discord_id, now, now, now, now),
      env.DB.prepare("INSERT INTO chat_messages(room_id,sender,body,client_id,created_at) SELECT ?,'customer',?,?,? WHERE EXISTS(SELECT 1 FROM chat_rooms WHERE id=?)").bind(id, msg, clientId, now, id)
    ]);
    if (!res[0].meta.changes) return json({error: 'Live Chat is currently full.', state: 'full'}, 409);
  } catch (e) {
    if (!/UNIQUE|constraint/i.test(String(e.message))) throw e;
    const mine = await env.DB.prepare('SELECT * FROM chat_rooms WHERE user_id=? AND slot IS NOT NULL').bind(user.discord_id).first();
    if (mine) return json({room: publicRoom(mine), messages: await messagesAfter(env, mine.id, 0), resumed: true});
    return json({error: 'Live Chat is currently full.', state: 'full'}, 409); // lost the race for the last slot
  }
  const room = await env.DB.prepare('SELECT * FROM chat_rooms WHERE id=?').bind(id).first();
  return json({room: publicRoom(room), messages: await messagesAfter(env, id, 0)}, 201);
}

async function ownRoom(env, user, id) {
  if (!ROOM_ID.test(id || '')) fail(404, 'Chat not found.');
  const room = await env.DB.prepare('SELECT * FROM chat_rooms WHERE id=? AND user_id=?').bind(id, user.discord_id).first();
  if (!room) fail(404, 'Chat not found.'); // same answer whether it exists or belongs to someone else
  return room;
}

async function customerRoute(request, env, path, method, url) {
  if (path === '/api/livechat/status' && method === 'GET') {
    await rate(request, env, 'lcstatus', 90, 60);
    await sweep(env);
    const user = await identity(request, env).catch(() => null);
    let room = null;
    if (user) { const r = await env.DB.prepare('SELECT * FROM chat_rooms WHERE user_id=? AND slot IS NOT NULL').bind(user.discord_id).first(); if (r) room = publicRoom(r); }
    return json({state: await availability(env), signed_in: !!user, room}); // generic state only
  }
  if (path === '/api/livechat/report' && method === 'POST') return report(request, env, url);
  const user = await identity(request, env);
  if (!user) fail(401, 'Log in to use Live Chat.');
  if (path === '/api/livechat/rooms' && method === 'POST') return createRoom(request, env, user);
  if (path === '/api/livechat/rooms/current' && method === 'GET') {
    await sweep(env);
    const r = await env.DB.prepare('SELECT * FROM chat_rooms WHERE user_id=? AND slot IS NOT NULL').bind(user.discord_id).first();
    return json(r ? {room: publicRoom(r), messages: await messagesAfter(env, r.id, 0)} : {room: null, messages: []});
  }
  const m = path.match(/^\/api\/livechat\/rooms\/([0-9a-f-]{36})(?:\/(messages|close))?$/);
  if (!m) fail(404, 'This API route does not exist.');
  const room = await ownRoom(env, user, m[1]);
  if (!m[2] && method === 'GET') {
    if (room.status !== 'closed') await env.DB.prepare('UPDATE chat_rooms SET customer_seen=? WHERE id=? AND status<>\'closed\'').bind(nowSec(), room.id).run();
    await sweep(env);
    const fresh = await env.DB.prepare('SELECT * FROM chat_rooms WHERE id=?').bind(room.id).first();
    return json({room: publicRoom(fresh), messages: await messagesAfter(env, room.id, url.searchParams.get('after'))});
  }
  if (m[2] === 'messages' && method === 'POST') {
    await rate(request, env, 'lcmsg', 120, 60);
    const {msg, clientId} = messageText(await body(request)), now = nowSec();
    const row = await insertMessage(env, room.id, 'customer', null, msg, clientId, "status<>'closed' AND user_id=?", [user.discord_id], now);
    await env.DB.prepare('UPDATE chat_rooms SET customer_seen=? WHERE id=?').bind(now, room.id).run();
    return json({message: row}, 201);
  }
  if (m[2] === 'close' && method === 'POST') {
    await env.DB.prepare("UPDATE chat_rooms SET status='closed',slot=NULL,closed_at=?,closed_by='customer',close_reason='closed_by_customer' WHERE id=? AND status<>'closed'").bind(nowSec(), room.id).run();
    return json({ok: true});
  }
  fail(405, 'This method is not supported.');
}

// ---- support-report fallback (existing inbox = feedback table) ---------------------------------
const REPORT_LABEL = {full: 'Live Chat Full', unavailable: 'Staff Unavailable', available: 'Support Request'};
async function report(request, env, url) {
  const sender = await identity(request, env);
  if (!sender) fail(401, 'Log in to submit a support report.');
  const b = await body(request);
  if (text(b.website, 200)) return json({ok: true}); // honeypot
  await rate(request, env, 'lcreport', 5, 600);
  const message = text(b.message, 5000, true), name = text(b.discord_name, 100);
  if (env.TURNSTILE_SECRET) {
    const token = text(b.turnstile_token, 2048, true), form = new FormData();
    form.set('secret', env.TURNSTILE_SECRET); form.set('response', token);
    const r = await (await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {method: 'POST', body: form})).json();
    if (!r.success || r.hostname !== url.hostname || r.action !== 'support-report') fail(400, 'Spam verification failed. Please try again.');
  }
  if (!sender.uid) fail(500, 'Your member ID is not ready yet. Please reload the page and try again.');
  const stored = `[Support Report · ${REPORT_LABEL[await availability(env)]}] ${message}`, now = nowSec();
  const dupe = await env.DB.prepare('SELECT f.ref FROM feedback f JOIN feedback_senders s ON s.ref=f.ref WHERE s.uid=? AND s.created_at>=? AND f.message=?').bind(sender.uid, now - 60, stored).first();
  if (dupe) return json({ok: true, ref: dupe.ref, duplicate: true});
  let ref = '';
  for (let i = 0; i < 6; i++) {
    ref = makeRef();
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO feedback(type,message,discord_name,ref) VALUES(?,?,?,?)').bind('Feedback', stored, name, ref),
        env.DB.prepare('INSERT INTO feedback_senders(ref,uid,created_at) VALUES(?,?,?)').bind(ref, sender.uid, now),
        env.DB.prepare('DELETE FROM feedback_senders WHERE created_at<?').bind(now - SENDER_LINK_DAYS * 86400)
      ]);
      break;
    } catch (e) { if (i === 5 || !/UNIQUE|constraint/i.test(String(e.message))) throw e; }
  }
  return json({ok: true, ref}, 201); // only reached after the batch committed
}

// ---- staff console (/api/admin/livechat/...) -------------------------------------------------------
async function staffRoute(request, env, path, method, url) {
  const user = await identity(request, env);
  requireArea(user, 'livechat'); // 401/403 for anyone who is not Owner or an admin with the livechat permission
  const me = user.discord_id, now = nowSec();
  const touch = () => env.DB.prepare('INSERT INTO staff_presence(user_id,session_id,last_seen) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET session_id=excluded.session_id,last_seen=excluded.last_seen').bind(me, user.session_id, now).run();
  const summary = async () => { const r = await env.DB.prepare("SELECT count(*) open, sum(status='waiting') waiting FROM chat_rooms WHERE slot IS NOT NULL").first(); return {open: r.open, waiting: r.waiting || 0, capacity: MAX_ROOMS}; };
  if (path === '/api/admin/livechat/heartbeat' && method === 'POST') { await touch(); await sweep(env); return json({ok: true, ttl: PRESENCE_TTL, ...await summary()}); }
  if (path === '/api/admin/livechat' && method === 'GET') {
    await sweep(env);
    const rows = await env.DB.prepare(
      `SELECT r.id,r.status,r.slot,r.assigned_to,r.created_at,r.last_activity,u.username,u.uid,
       (SELECT body FROM chat_messages WHERE room_id=r.id ORDER BY id DESC LIMIT 1) preview
       FROM chat_rooms r LEFT JOIN users u ON u.discord_id=r.user_id WHERE r.slot IS NOT NULL ORDER BY r.slot`).all();
    return json({...await summary(), online: await staffOnline(env), rooms: rows.results.map(r => ({id: r.id, status: r.status, slot: r.slot, created_at: r.created_at, last_activity: r.last_activity, customer: r.username || 'Unknown', uid: r.uid || null, preview: (r.preview || '').slice(0, 120), mine: r.assigned_to === me, claimed: !!r.assigned_to}))});
  }
  const m = path.match(/^\/api\/admin\/livechat\/rooms\/([0-9a-f-]{36})(?:\/(messages|claim|release|close))?$/);
  if (!m) fail(404, 'This API route does not exist.');
  const room = await env.DB.prepare('SELECT r.*,u.username FROM chat_rooms r LEFT JOIN users u ON u.discord_id=r.user_id WHERE r.id=?').bind(m[1]).first();
  if (!room) fail(404, 'Chat not found.');
  const isMine = room.assigned_to === me, canManage = isMine || user.owner;
  const view = r => ({id: r.id, status: r.status, close_reason: r.close_reason || null, customer: r.username || 'Unknown', mine: r.assigned_to === me, claimed: !!r.assigned_to});
  if (!m[2] && method === 'GET') {
    if (!(room.status === 'waiting' || canManage || (room.status === 'closed' && !room.assigned_to))) fail(403, 'Another staff member is handling this chat.');
    await touch();
    return json({room: view(room), messages: await env.DB.prepare('SELECT id,sender,body,created_at FROM chat_messages WHERE room_id=? AND id>? ORDER BY id LIMIT 200').bind(room.id, Math.max(0, parseInt(url.searchParams.get('after') || '0', 10) || 0)).all().then(r => r.results)});
  }
  if (method !== 'POST') fail(405, 'This method is not supported.');
  const b = await body(request);
  if (m[2] === 'claim') {
    await touch();
    const take = user.owner && b.takeover === true;
    const res = await env.DB.prepare(`UPDATE chat_rooms SET status='active',assigned_to=?,last_activity=? WHERE id=? AND ${take ? "status<>'closed'" : "status='waiting'"}`).bind(me, now, room.id).run();
    if (!res.meta.changes && !(isMine && room.status === 'active')) fail(409, room.status === 'closed' ? 'This chat has ended.' : 'Another staff member already took this chat.');
    if (res.meta.changes) await audit(env, user, take ? 'take over chat' : 'claim chat', room.id).run();
    return json({ok: true});
  }
  if (m[2] === 'release') {
    if (!canManage) fail(403, 'Only the staff member handling this chat can release it.');
    await env.DB.prepare("UPDATE chat_rooms SET status='waiting',assigned_to=NULL,waiting_since=? WHERE id=? AND status='active'").bind(now, room.id).run();
    return json({ok: true});
  }
  if (m[2] === 'messages') {
    if (!canManage) fail(403, 'Claim this chat before replying.');
    const {msg, clientId} = messageText(b);
    await touch();
    const row = await insertMessage(env, room.id, 'staff', me, msg, clientId, "status='active' AND (assigned_to=? OR ?=1)", [me, user.owner ? 1 : 0], now);
    return json({message: row}, 201);
  }
  if (m[2] === 'close') {
    if (!(canManage || room.status === 'waiting')) fail(403, 'Only the staff member handling this chat can close it.');
    const res = await env.DB.prepare("UPDATE chat_rooms SET status='closed',slot=NULL,closed_at=?,closed_by='staff',close_reason='closed_by_staff' WHERE id=? AND status<>'closed'").bind(now, room.id).run();
    if (res.meta.changes) await audit(env, user, 'close chat', room.id).run();
    return json({ok: true});
  }
  fail(404, 'This API route does not exist.');
}

export async function livechatRoute(request, env, path) {
  const method = request.method, url = new URL(request.url);
  if (method !== 'GET' && method !== 'HEAD') checkOrigin(request);
  return path.startsWith('/api/admin/livechat') ? staffRoute(request, env, path, method, url) : customerRoute(request, env, path, method, url);
}
