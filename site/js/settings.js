/* Account Settings: linked sign-in providers (Discord, Google, Facebook).
   All rules are enforced by the Worker; the buttons here only mirror them. */
import {$, esc, request, notice} from '/js/app.js';

const main = $('#main');
const LABELS = {discord: 'Discord', google: 'Google', facebook: 'Facebook'};
const MESSAGES = {
  google_unavailable: 'Google linking is not available right now.',
  google_cancelled: 'Google linking was cancelled. Nothing was changed.',
  google_state: 'The Google link request expired or could not be verified. Please try again.',
  google_failed: 'Google could not complete the link. Please try again.',
  google_in_use: 'That Google account is already linked to a different Pinoy Legends account, so it cannot be linked here.',
  google_has_other: 'Your account already has a Google account linked. Unlink it first to connect a different one.',
  google_session: 'Your session changed while linking. Please try again.',
  facebook_unavailable: 'Facebook linking is not available right now.',
  facebook_cancelled: 'Facebook linking was cancelled. Nothing was changed.',
  facebook_state: 'The Facebook link request expired or could not be verified. Please try again.',
  facebook_failed: 'Facebook could not complete the link. Please try again.',
  facebook_in_use: 'That Facebook account is already linked to a different Pinoy Legends account, so it cannot be linked here.',
  facebook_has_other: 'Your account already has a Facebook account linked. Unlink it first to connect a different one.',
  facebook_session: 'Your session changed while linking. Please try again.',
  facebook_linked: 'Facebook is now linked to your account.',
  rate_limited: 'Too many attempts. Please wait a little and try again.',
  google_linked: 'Google is now linked to your account.'
};
const ICONS = {
  discord: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="#5865F2" d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.74 19.74 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.3 12.3 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.095 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.095 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg>',
  google: '<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>',
  facebook: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="12" fill="#1877F2"/><path fill="#fff" d="M16.67 15.47 17.2 12h-3.33V9.75c0-.95.47-1.88 1.96-1.88h1.52V4.92s-1.38-.24-2.7-.24c-2.75 0-4.55 1.67-4.55 4.69V12H7.04v3.47h3.06V24h3.77v-8.53z"/></svg>'
};
const REASONS = {last: 'This is your only sign-in method. Link another one before unlinking it.', admin: 'Owner and admin access is tied to Discord, so it cannot be unlinked.', discord_original: 'Discord can only be the sign-in method an account was created with. To use Discord, log out and log in with Discord.'};

let data = null, confirming = null, avatarData = null, avatarBusy = false;

function row(p) {
  const name = LABELS[p.provider];
  let status, action = '';
  if (p.linked) {
    status = '<span class="identity-badge ok">Connected</span>';
    if (p.can_unlink) action = confirming === p.provider
      ? `<div class="identity-confirm" role="group" aria-label="Confirm unlinking ${name}"><p>Unlink ${name}? You will no longer be able to sign in with it. You will stay logged in now.${p.provider === 'discord' ? ' Logging in with Discord again would create a separate, new account, and Discord cannot be linked back to this one.' : ''}</p><div class="actions"><button type="button" class="secondary" data-confirm-unlink="${p.provider}">Yes, unlink ${name}</button><button type="button" class="secondary" data-cancel-unlink>Cancel</button></div></div>`
      : `<button type="button" class="secondary" data-unlink="${p.provider}">Unlink</button>`;
    else action = `<button type="button" class="secondary" disabled aria-disabled="true" title="${esc(REASONS[p.reason] || '')}">Unlink</button>`;
  } else if (p.available) {
    status = '<span class="identity-badge">Not connected</span>';
    action = `<button type="button" data-link="${p.provider}">Connect ${name}</button>`;
  } else {
    status = p.reason ? '<span class="identity-badge">Not connected</span>' : '<span class="identity-badge muted">Not available</span>';
  }
  const detail = p.linked ? (p.email ? esc(p.email) : '') : '';
  const hint = (p.linked && !p.can_unlink) || (!p.linked && !p.available && p.reason) ? `<p class="help">${esc(REASONS[p.reason] || '')}</p>` : '';
  return `<li class="identity-row"><span class="identity-icon">${ICONS[p.provider]}</span><div class="identity-main"><strong>${name}</strong>${detail ? `<small>${detail}</small>` : ''}${status}${hint}</div><div class="identity-action">${action}</div></li>`;
}

function avatarSection() {
  if (!avatarData) return '';
  const cur = avatarData.preset;
  const group = (title, style) => `<div class="av-group" role="group" aria-label="${title}"><h3>${title}</h3><div class="av-grid">${avatarData.presets.filter(p => p.style === style).map(p => `<button type="button" class="av-opt" data-preset="${esc(p.id)}" aria-pressed="${cur === p.id}" aria-label="${esc(p.name)}"><img src="${esc(p.url)}" alt="" width="72" height="72" loading="lazy" decoding="async"><span>${esc(p.name)}</span></button>`).join('')}</div></div>`;
  return `<section class="card" id="avatar-card"><h2>Profile avatar</h2><p class="help">Pick a built-in anime avatar, or keep using your Discord avatar. Your choice is shown on your profile, your posts and the Staff page if you are on the team. Nothing is uploaded.</p><div id="avatar-notice" class="message" role="status" aria-live="polite" hidden></div><div class="av-current"><button type="button" class="av-opt av-discord" data-preset="" aria-pressed="${!cur}" ${avatarData.has_discord_avatar ? '' : 'disabled'}><span class="av-discord-i">${ICONS.discord}</span><span>Discord avatar</span></button>${avatarData.has_discord_avatar ? '' : '<p class="help">No Discord avatar is available for this account.</p>'}</div>${group('Masculine designs', 'masculine')}${group('Feminine designs', 'feminine')}</section>`;
}

function render() {
  main.innerHTML = `<div class="wide-text"><h1>Account settings</h1><p class="page-subtitle">Choose how you sign in to Pinoy Legends. All linked methods open the same account.</p>
  <section class="card"><h2>Sign-in methods</h2><div id="identity-notice" class="message" role="status" aria-live="polite" hidden></div><ul class="identity-list">${data.providers.map(row).join('')}</ul><p class="help">Linking never changes your display name or avatar. Keep at least one method linked so you cannot lock yourself out.</p></section>
  ${avatarSection()}
  <p><a class="secondary button" href="/profile">Back to profile</a></p></div>`;
}

function say(message, error = false) {
  const el = $('#identity-notice');
  if (!el) return;
  el.hidden = !message;
  notice(el, message, error);
  el.classList.toggle('error', error);
}

async function load() {
  try { data = await request('/api/account/identities'); }
  catch (e) {
    main.innerHTML = e.status === 401
      ? '<section class="card wide-text"><h1>Account settings</h1><p>Log in to manage your sign-in methods.</p><a class="button" href="/login">Log in</a></section>'
      : `<section class="card wide-text"><h1>Account settings</h1><p>${esc(e.message)}</p></section>`;
    return false;
  }
  render();
  return true;
}

document.addEventListener('click', async e => {
  const t = e.target.closest('[data-link],[data-unlink],[data-confirm-unlink],[data-cancel-unlink]');
  if (!t || !main.contains(t)) return;
  if (t.dataset.unlink) { confirming = t.dataset.unlink; render(); $('[data-confirm-unlink]')?.focus(); return; }
  if ('cancelUnlink' in t.dataset) { const p = confirming; confirming = null; render(); $(`[data-unlink="${p}"]`)?.focus(); return; }
  t.disabled = true;
  try {
    if (['google', 'facebook'].includes(t.dataset.link)) { const {url} = await request(`/auth/${t.dataset.link}/link`, {method: 'POST', body: {}}); location.assign(url); return; }
    if (t.dataset.confirmUnlink) {
      const provider = t.dataset.confirmUnlink;
      data = await request('/api/account/unlink', {method: 'POST', body: {provider}});
      confirming = null; render(); say(`${LABELS[provider]} was unlinked. You are still logged in.`);
    }
  } catch (err) {
    t.disabled = false;
    if (t.dataset.confirmUnlink) { confirming = null; await load(); }
    say(err.message, true);
  }
});

async function loadAvatars() {
  try { avatarData = await request('/api/account/avatar'); render(); } catch { /* signed out, or presets unavailable: the sign-in section still works */ }
}

document.addEventListener('click', async e => {
  const t = e.target.closest('[data-preset]');
  if (!t || !main.contains(t) || avatarBusy || t.disabled) return;
  avatarBusy = true;
  const wanted = t.dataset.preset || null;
  try {
    const r = await request('/api/account/avatar', {method: 'POST', body: {preset: wanted}});
    avatarData.preset = r.preset; render();
    say2(wanted ? 'Your avatar was updated.' : 'You are using your Discord avatar again.');
  } catch (err) { say2(err.message, true); }
  finally { avatarBusy = false; document.querySelector(`[data-preset="${CSS.escape(wanted || '')}"]`)?.focus({preventScroll: true}); }
});

function say2(message, error = false) {
  const el = $('#avatar-notice');
  if (!el) return;
  el.hidden = !message;
  notice(el, message, error);
}

if (await load()) {
  await loadAvatars();
  const params = new URLSearchParams(location.search), code = params.get('auth_error') || params.get('notice');
  if (code) { say(MESSAGES[code] || 'Something went wrong. Please try again.', params.has('auth_error')); history.replaceState(null, '', location.pathname); }
}
