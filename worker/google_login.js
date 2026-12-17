// Google OAuth2 / OpenID Connect (Authorization Code + PKCE S256). Everything secret stays in the Worker.
//   GET  /auth/google/login     start a sign-in            (mode "login")
//   POST /auth/google/link      start linking, logged in   (mode "link", returns {url})
//   GET  /auth/google/callback  finish either flow
// The Discord flow (auth.js) is not touched; sessions use the exact same table and cookie format.
import {checkOrigin, configured, fail, identity, json, rate} from './auth.js';
import {ensureSchema, findIdentity, loadIdentities, newUserId} from './identities.js';

const enc = new TextEncoder(), dec = new TextDecoder();
const COOKIE = 'pl_gstate', STATE_TTL = 600;
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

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

export function googleConfigured(env) {
  return configured(env) && /^[\w.-]+\.apps\.googleusercontent\.com$/.test(env.GOOGLE_CLIENT_ID || '')
    && !!env.GOOGLE_CLIENT_SECRET && env.GOOGLE_CLIENT_SECRET !== 'GOOGLE_CLIENT_SECRET' && /^https:\/\//.test(env.GOOGLE_REDIRECT_URI || '');
}
const redirectOk = (env, url) => env.GOOGLE_REDIRECT_URI === url.origin + '/auth/google/callback';

// The signed state cookie carries the PKCE verifier, nonce, mode and (for linking) the authenticated account.
const setState = async (env, data) => { const p = b64u(enc.encode(JSON.stringify(data))); return `${COOKIE}=${p}.${await hmac(env.SESSION_SECRET, 'g:' + p)}; HttpOnly; Secure; SameSite=Lax; Path=/auth/google; Max-Age=${STATE_TTL}`; };
const clearState = `${COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/auth/google; Max-Age=0`;
async function readState(request, env) {
  const [p, sig] = cookie(request, COOKIE).split('.');
  if (!p || !sig || !equal(await hmac(env.SESSION_SECRET, 'g:' + p), sig)) return null;
  try { const d = JSON.parse(dec.decode(unb64u(p))); return d && d.e > Math.floor(Date.now() / 1000) && ['login', 'link'].includes(d.m) ? d : null; } catch { return null; }
}

function redirect(location, cookies = []) {
  const h = new Headers({Location: location, 'Cache-Control': 'no-store'});
  for (const c of cookies) h.append('Set-Cookie', c);
  return new Response(null, {status: 302, headers: h});
}

async function begin(env, mode, userId) {
  const verifier = rand(64), state = rand(32), nonce = rand(16);
  const challenge = b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(verifier))));
  const target = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  target.search = new URLSearchParams({client_id: env.GOOGLE_CLIENT_ID, redirect_uri: env.GOOGLE_REDIRECT_URI, response_type: 'code', scope: 'openid email profile', state, nonce, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account'}).toString();
  return {url: target.href, cookie: await setState(env, {s: state, v: verifier, n: nonce, m: mode, u: userId || null, e: Math.floor(Date.now() / 1000) + STATE_TTL})};
}

// Validates the claims of the ID token that Google returned directly from its token endpoint over TLS.
function readClaims(idToken, env, nonce) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) return null;
  let c; try { c = JSON.parse(dec.decode(unb64u(parts[1]))); } catch { return null; }
  const now = Math.floor(Date.now() / 1000);
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!ISSUERS.includes(c.iss) || !aud.includes(env.GOOGLE_CLIENT_ID) || (aud.length > 1 && c.azp !== env.GOOGLE_CLIENT_ID)) return null;
  if (typeof c.exp !== 'number' || c.exp < now - 60 || (typeof c.iat === 'number' && c.iat > now + 300)) return null;
  if (typeof c.sub !== 'string' || !c.sub || c.sub.length > 255 || c.nonce !== nonce) return null;
  return c;
}

const displayName = c => {
  const name = String(c.name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim() || String(c.email || '').split('@')[0].replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (name || 'Google member').slice(0, 100);
};

async function callback(request, env, url) {
  if (request.method !== 'GET') fail(405, 'Invalid login callback.');
  const ctx = googleConfigured(env) ? await readState(request, env) : null;
  const home = ctx?.m === 'link' ? '/settings' : '/login';
  const done = (loc, extra = []) => redirect(loc, [clearState, ...extra]);
  const bad = code => done(`${home}?auth_error=${code}`);
  if (!googleConfigured(env) || !redirectOk(env, url)) return bad('google_unavailable');
  if (!ctx) return done('/login?auth_error=google_state');
  if (!equal(ctx.s, url.searchParams.get('state') || '')) return bad('google_state');
  if (url.searchParams.has('error')) return bad(url.searchParams.get('error') === 'access_denied' ? 'google_cancelled' : 'google_failed');
  const code = url.searchParams.get('code');
  if (!code) return bad('google_failed');
  try { await rate(request, env, 'google-callback', 20, 600); } catch (e) { if (e.status === 429) return bad('rate_limited'); throw e; }

  let claims;
  try {
    const res = await fetch('https://oauth2.googleapis.com/token', {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: new URLSearchParams({client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, code, code_verifier: ctx.v, grant_type: 'authorization_code', redirect_uri: env.GOOGLE_REDIRECT_URI})});
    if (!res.ok) return bad('google_failed');
    claims = readClaims((await res.json()).id_token, env, ctx.n);
  } catch { return bad('google_failed'); }
  if (!claims) return bad('google_failed');

  await ensureSchema(env);
  const sub = claims.sub, email = typeof claims.email === 'string' && claims.email.length <= 320 ? claims.email.toLowerCase() : null, verified = claims.email_verified === true || claims.email_verified === 'true' ? 1 : 0;
  const existing = await findIdentity(env, 'google', sub);

  if (ctx.m === 'link') {
    const me = await identity(request, env);
    if (!me || me.discord_id !== ctx.u) return bad('google_session');
    const mine = (await loadIdentities(env, me.discord_id)).find(i => i.provider === 'google');
    if (existing) return existing.user_id === me.discord_id ? done('/settings?notice=google_linked') : bad('google_in_use');
    if (mine) return bad('google_has_other');
    try {
      await env.DB.prepare("INSERT INTO user_identities(user_id,provider,provider_user_id,email,email_verified) VALUES(?,'google',?,?,?)").bind(me.discord_id, sub, email, verified).run();
    } catch (e) { return bad(/UNIQUE|constraint/i.test(String(e.message)) ? 'google_in_use' : 'google_failed'); }
    return done('/settings?notice=google_linked');
  }

  // mode "login": an unlinked Google account always gets its own new account (never an email-based merge).
  let userId = existing?.user_id;
  if (userId) {
    await env.DB.batch([
      env.DB.prepare('UPDATE user_identities SET email=?,email_verified=? WHERE provider=\'google\' AND provider_user_id=?').bind(email, verified, sub),
      env.DB.prepare("UPDATE users SET last_login=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE discord_id=?").bind(userId)
    ]);
  } else {
    userId = newUserId();
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO users(discord_id,username,avatar) VALUES(?,?,NULL)').bind(userId, displayName(claims)),
        env.DB.prepare("INSERT INTO user_identities(user_id,provider,provider_user_id,email,email_verified) VALUES(?,'google',?,?,?)").bind(userId, sub, email, verified)
      ]);
    } catch (e) { // a parallel first login created it already: the batch rolled back, use that account
      const again = await findIdentity(env, 'google', sub);
      if (!again) throw e;
      userId = again.user_id;
    }
  }
  const sid = crypto.randomUUID(), now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO sessions(id,discord_id,expires_at) VALUES(?,?,?)').bind(sid, userId, now + 604800),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at<?').bind(now)
  ]);
  return done('/profile', [`pl_session=${sid}.${await hmac(env.SESSION_SECRET, sid)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800`]);
}

export async function googleRoute(request, env, path) {
  const url = new URL(request.url);
  if (path === '/auth/google/callback') return callback(request, env, url);

  if (path === '/auth/google/login') {
    if (request.method !== 'GET') fail(405, 'Use the login link.');
    if (!googleConfigured(env) || !redirectOk(env, url)) return redirect('/login?auth_error=google_unavailable');
    if (await identity(request, env)) return redirect('/profile');
    try { await rate(request, env, 'google-login', 20, 600); } catch (e) { if (e.status === 429) return redirect('/login?auth_error=rate_limited'); throw e; }
    const {url: target, cookie: c} = await begin(env, 'login');
    return redirect(target, [c]);
  }

  if (path === '/auth/google/link') {
    if (request.method !== 'POST') fail(405, 'Use the Connect button in Account Settings.');
    checkOrigin(request);
    if (!googleConfigured(env) || !redirectOk(env, url)) fail(503, 'Google linking is not available right now.');
    const me = await identity(request, env);
    if (!me) fail(401, 'Please log in first.');
    await rate(request, env, 'google-link', 20, 600);
    const mine = (await loadIdentities(env, me.discord_id)).find(i => i.provider === 'google');
    if (mine) fail(409, 'A Google account is already linked. Unlink it first to connect a different one.');
    const {url: target, cookie: c} = await begin(env, 'link', me.discord_id);
    const res = json({url: target});
    res.headers.append('Set-Cookie', c);
    return res;
  }
  fail(404, 'This login route does not exist.');
}
