// Account Settings API: list linked providers and unlink one.
import {body, checkOrigin, fail, identity, json, rate} from './auth.js';
import {PROVIDERS, loadIdentities, unlinkIdentity} from './identities.js';
import {googleConfigured} from './google_login.js';
import {facebookConfigured} from './facebook_login.js';

async function summary(env, user) {
  const identities = await loadIdentities(env, user.discord_id);
  const count = identities.length;
  const providers = PROVIDERS.map(p => {
    const row = identities.find(i => i.provider === p);
    // Discord can only be the original sign-in method of an account: the Discord login (auth.js) always opens the account
    // whose key is that Discord ID, so a Discord ID cannot be attached to a Google/Facebook-created account.
    const out = {provider: p, linked: !!row, available: (p === 'google' && googleConfigured(env)) || (p === 'facebook' && facebookConfigured(env))};
    if (!row && p === 'discord') out.reason = 'discord_original';
    if (row) {
      out.linked_at = row.linked_at;
      if (row.email) out.email = row.email;
      out.can_unlink = count > 1;
      if (count <= 1) out.reason = 'last';
      else if (p === 'discord' && row.provider_user_id === user.discord_id && (user.owner || user.admin_row)) { out.can_unlink = false; out.reason = 'admin'; }
    }
    return out;
  });
  return {providers, linked_count: count};
}

export async function accountRoute(request, env, path) {
  const user = await identity(request, env);
  if (!user) fail(401, 'Please log in to manage your account.');
  if (path === '/api/account/identities') {
    if (request.method !== 'GET') fail(405, 'Use GET for this request.');
    return json(await summary(env, user));
  }
  if (path === '/api/account/unlink') {
    if (request.method !== 'POST') fail(405, 'Use POST for this request.');
    checkOrigin(request);
    await rate(request, env, 'unlink', 20, 600);
    const b = await body(request);
    if (!PROVIDERS.includes(b.provider)) fail(400, 'Choose Discord, Google or Facebook to unlink.');
    await unlinkIdentity(env, user, b.provider);
    return json({ok: true, ...await summary(env, {...user, discord_id: (await currentKey(env, user)) })});
  }
  fail(404, 'This account route does not exist.');
}

// Unlinking Discord can change the account key; the current session now points at the new one.
async function currentKey(env, user) {
  const row = await env.DB.prepare('SELECT discord_id FROM sessions WHERE id=?').bind(user.session_id).first();
  return row?.discord_id || user.discord_id;
}
