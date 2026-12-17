// Facebook Login (OAuth 2.0 Authorization Code). The App Secret and access token never leave the Worker.
//   GET  /auth/facebook/login     start a sign-in            (mode "login")
//   POST /auth/facebook/link      start linking, logged in   (mode "link", returns {url})
//   GET  /auth/facebook/callback  finish either flow
import {checkOrigin, configured, fail, identity, json, rate} from './auth.js';
import {ensureSchema, findIdentity, loadIdentities, newUserId} from './identities.js';

const enc = new TextEncoder(), dec = new TextDecoder();
const COOKIE = 'pl_fstate', STATE_TTL = 600;
const GRAPH = 'v26.0';

const b64u = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const rand = n => b64u(crypto.getRandomValues(new Uint8Array(n)));
const hex = buf => [...new Uint8Array(buf)].map(v => v.toString(16).padStart(2, '0')).join('');
async function hmac(secret, value) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(value)));
}
function equal(a, b) { if (a.length !== b.length) return false; let n = 0; for (let i = 0; i < a.length; i++) n |= a.charCodeAt(i) ^ b.charCodeAt(i); return n === 0; }
function cookie(request, name) { return request.headers.get('Cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith(name + '='))?.slice(name.length + 1) || ''; }

export function facebookConfigured(env) {
  return configured(env) && /^\d{5,32}$/.test(env.FACEBOOK_APP_ID || '')
    && !!env.FACEBOOK_APP_SECRET && /^https:\/\//.test(env.FACEBOOK_REDIRECT_URI || '');
}
const redirectOk = (env, url) => env.FACEBOOK_REDIRECT_URI === url.origin + '/auth/facebook/callback';

// Logs which checks fail (names only, never values). View with: npx wrangler tail
function logSetup(env, url) {
  const failed = [
    !configured(env) && 'Discord base setup (incl. SESSION_SECRET)',
    !/^\d{5,32}$/.test(env.FACEBOOK_APP_ID || '') && 'FACEBOOK_APP_ID',
    !env.FACEBOOK_APP_SECRET && 'FACEBOOK_APP_SECRET',
    !redirectOk(env, url) && 'FACEBOOK_REDIRECT_URI (expected ' + url.origin + '/auth/facebook/callback)'
  ].filter(Boolean);
  if (failed.length) console.log('Facebook setup failed:', failed.join(', '));
}

const setState = async (env, data) => { const p = b64u(enc.encode(JSON.stringify(data))); return `${COOKIE}=${p}.${await hmac(env.SESSION_SECRET, 'f:' + p)}; HttpOnly; Secure; SameSite=Lax; Path=/auth/facebook; Max-Age=${STATE_TTL}`; };
const clearState = `${COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/auth/facebook; Max-Age=0`;
async function readState(request, env) {
  const [p, sig] = cookie(request, COOKIE).split('.');
  if (!p || !sig || !equal(await hmac(env.SESSION_SECRET, 'f:' + p), sig)) return null;
  try { const d = JSON.parse(dec.decode(unb64u(p))); return d && d.e > Math.floor(Date.now() / 1000) && ['login', 'link'].includes(d.m) ? d : null; } catch { return null; }
}

function redirect(location, cookies = []) {
  const h = new Headers({Location: location, 'Cache-Control': 'no-store'});
  for (const c of cookies) h.append('Set-Cookie', c);
  return new Response(null, {status: 302, headers: h});
}

async function begin(env, mode, userId) {
  const state = rand(32);
  const target = new URL(`https://www.facebook.com/${GRAPH}/dialog/oauth`);
  target.search = new URLSearchParams({client_id: env.FACEBOOK_APP_ID, redirect_uri: env.FACEBOOK_REDIRECT_URI, response_type: 'code', scope: 'public_profile,email', state}).toString();
  return {url: target.href, cookie: await setState(env, {s: state, m: mode, u: userId || null, e: Math.floor(Date.now() / 1000) + STATE_TTL})};
}

// Exchanges the code, then reads only id, name and email. Returns null on any failure.
async function fetchProfile(env, code) {
  const res = await fetch(`https://graph.facebook.com/${GRAPH}/oauth/access_token`, {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: new URLSearchParams({client_id: env.FACEBOOK_APP_ID, client_secret: env.FACEBOOK_APP_SECRET, redirect_uri: env.FACEBOOK_REDIRECT_URI, code})});
  if (!res.ok) return null;
  const token = (await res.json()).access_token;
  if (typeof token !== 'string' || !token) return null;
  const me = new URL(`https://graph.facebook.com/${GRAPH}/me`);
  me.search = new URLSearchParams({fields: 'id,name,email', appsecret_proof: await hmac(env.FACEBOOK_APP_SECRET, token)}).toString();
  const profile = await fetch(me, {headers: {Authorization: `Bearer ${token}`}});
  if (!profile.ok) return null;
  const p = await profile.json();
  return typeof p.id === 'string' && /^\d{1,32}$/.test(p.id) ? p : null;
}

const displayName = p => (String(p.name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim() || 'Facebook member').slice(0, 100);

async function callback(request, env, url) {
  if (request.method !== 'GET') fail(405, 'Invalid login callback.');
  const ctx = facebookConfigured(env) ? await readState(request, env) : null;
  const home = ctx?.m === 'link' ? '/settings' : '/login';
  const done = (loc, extra = []) => redirect(loc, [clearState, ...extra]);
  const bad = code => done(`${home}?auth_error=${code}`);
  if (!facebookConfigured(env) || !redirectOk(env, url)) return bad('facebook_unavailable');
  if (!ctx) return done('/login?auth_error=facebook_state');
  if (!equal(ctx.s, url.searchParams.get('state') || '')) return bad('facebook_state');
  if (url.searchParams.has('error')) return bad(url.searchParams.get('error') === 'access_denied' ? 'facebook_cancelled' : 'facebook_failed');
  const code = url.searchParams.get('code');
  if (!code) return bad('facebook_failed');
  try { await rate(request, env, 'facebook-callback', 20, 600); } catch (e) { if (e.status === 429) return bad('rate_limited'); throw e; }

  let profile;
  try { profile = await fetchProfile(env, code); } catch { return bad('facebook_failed'); }
  if (!profile) return bad('facebook_failed');

  await ensureSchema(env);
  // Facebook gives no "verified" flag, so email is display-only and stored as unverified. It is never used to match accounts.
  const sub = profile.id, email = typeof profile.email === 'string' && profile.email.length <= 320 ? profile.email.toLowerCase() : null, verified = 0;
  const existing = await findIdentity(env, 'facebook', sub);

  if (ctx.m === 'link') {
    const me = await identity(request, env);
    if (!me || me.discord_id !== ctx.u) return bad('facebook_session');
    const mine = (await loadIdentities(env, me.discord_id)).find(i => i.provider === 'facebook');
    if (existing) return existing.user_id === me.discord_id ? done('/settings?notice=facebook_linked') : bad('facebook_in_use');
    if (mine) return bad('facebook_has_other');
    try {
      await env.DB.prepare("INSERT INTO user_identities(user_id,provider,provider_user_id,email,email_verified) VALUES(?,'facebook',?,?,?)").bind(me.discord_id, sub, email, verified).run();
    } catch (e) { return bad(/UNIQUE|constraint/i.test(String(e.message)) ? 'facebook_in_use' : 'facebook_failed'); }
    return done('/settings?notice=facebook_linked');
  }

  // mode "login": an unlinked Facebook account always gets its own new account (never an email-based merge).
  let userId = existing?.user_id;
  if (userId) {
    await env.DB.batch([
      env.DB.prepare('UPDATE user_identities SET email=?,email_verified=? WHERE provider=\'facebook\' AND provider_user_id=?').bind(email, verified, sub),
      env.DB.prepare("UPDATE users SET last_login=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE discord_id=?").bind(userId)
    ]);
  } else {
    userId = newUserId();
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO users(discord_id,username,avatar) VALUES(?,?,NULL)').bind(userId, displayName(profile)),
        env.DB.prepare("INSERT INTO user_identities(user_id,provider,provider_user_id,email,email_verified) VALUES(?,'facebook',?,?,?)").bind(userId, sub, email, verified)
      ]);
    } catch (e) { // a parallel first login created it already: the batch rolled back, use that account
      const again = await findIdentity(env, 'facebook', sub);
      if (!again) throw e;
      userId = again.user_id;
    }
  }
  const sid = crypto.randomUUID(), now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO sessions(id,discord_id,expires_at) VALUES(?,?,?)').bind(sid, userId, now + 604800),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at<?').bind(now)
  ]);
  return done('/profile#', [`pl_session=${sid}.${await hmac(env.SESSION_SECRET, sid)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800`]);
}

export async function facebookRoute(request, env, path) {
  const url = new URL(request.url);
  logSetup(env, url);
  if (path === '/auth/facebook/callback') return callback(request, env, url);

  if (path === '/auth/facebook/login') {
    if (request.method !== 'GET') fail(405, 'Use the login link.');
    if (!facebookConfigured(env) || !redirectOk(env, url)) return redirect('/login?auth_error=facebook_unavailable');
    if (await identity(request, env)) return redirect('/profile');
    try { await rate(request, env, 'facebook-login', 20, 600); } catch (e) { if (e.status === 429) return redirect('/login?auth_error=rate_limited'); throw e; }
    const {url: target, cookie: c} = await begin(env, 'login');
    return redirect(target, [c]);
  }

  if (path === '/auth/facebook/link') {
    if (request.method !== 'POST') fail(405, 'Use the Connect button in Account Settings.');
    checkOrigin(request);
    if (!facebookConfigured(env) || !redirectOk(env, url)) fail(503, 'Facebook linking is not available right now.');
    const me = await identity(request, env);
    if (!me) fail(401, 'Please log in first.');
    await rate(request, env, 'facebook-link', 20, 600);
    const mine = (await loadIdentities(env, me.discord_id)).find(i => i.provider === 'facebook');
    if (mine) fail(409, 'A Facebook account is already linked. Unlink it first to connect a different one.');
    const {url: target, cookie: c} = await begin(env, 'link', me.discord_id);
    const res = json({url: target});
    res.headers.append('Set-Cookie', c);
    return res;
  }
  fail(404, 'This login route does not exist.');
}
