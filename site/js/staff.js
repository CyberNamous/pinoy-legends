/* Public Staff directory: five views (Overview, Management, Development, Moderation, Creators) on one page.
   Data comes from GET /api/staff, which already contains only public fields. */
import {$, esc, request} from '/js/app.js';

const main = $('#main');
const FALLBACK = '/team-avatar/PL000000000000';
const PAGE_SIZE = 12;
const VIEWS = [
  ['overview', 'Overview', null, 'Everyone on the Pinoy Legends team.'],
  ['management', 'Management', 'management', 'The Owner, Community Managers and Administrators who guide the project and the community.'],
  ['development', 'Development', 'development', 'The developers building Pinoy Legends.'],
  ['moderation', 'Moderation', 'moderation', 'The moderators who keep our community fair and welcoming.'],
  ['creators', 'Creators', 'creators', 'Content Creators and Influencers who share Pinoy Legends with the world.']
];
const ICON = {
  overview: '<path d="M4 5h7v7H4zM13 5h7v4h-7zM13 11h7v8h-7zM4 14h7v5H4z"/>',
  management: '<path d="M3 8l4 3 5-6 5 6 4-3-2 10H5z"/>',
  development: '<path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/>',
  moderation: '<path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z"/>',
  creators: '<path d="M5 4l14 8-14 8z"/>'
};
const icon = k => `<svg class="sd-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;
const CROWN = '<svg class="sd-crown" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M3 8l4.5 3.5L12 5l4.5 6.5L21 8l-2 10H5z"/></svg>';

let data = null, counts = {}, view = fromHash(), q = '', role = '', pageNo = 1, loadedAt = 0, error = '';

function fromHash() { const h = location.hash.slice(1); return VIEWS.some(v => v[0] === h) ? h : 'overview'; }
const def = () => VIEWS.find(v => v[0] === view);
const inView = i => !def()[2] || i.dept === def()[2];
// Tab badges, stat tiles and "Showing X–Y of Z" are all derived from the same list, so they cannot disagree.
function tally() {
  counts = {management: 0, development: 0, moderation: 0, creators: 0, other: 0};
  for (const i of data.items) counts[i.dept] = (counts[i.dept] || 0) + 1;
  data.total = data.items.length;
}
const viewItems = () => (data?.items || []).filter(inView);
function filtered() {
  const needle = q.trim().toLowerCase();
  return viewItems().filter(i => (!role || i.role === role) && (!needle || i.name.toLowerCase().includes(needle) || i.role.toLowerCase().includes(needle)));
}

function card(i) {
  const inner = `<img class="sd-av" src="${esc(i.avatar || FALLBACK)}" alt="" width="96" height="96" loading="lazy" decoding="async"><span class="sd-body"><span class="sd-role">${i.owner ? CROWN : ''}${esc(i.role)}</span><span class="sd-name">${esc(i.name)}</span></span>`;
  const cls = `sd-card sd-${esc(i.dept)}${i.owner ? ' sd-owner' : ''}${i.placeholder ? ' sd-placeholder' : ''}`;
  return /^PL\d{12}$/.test(i.uid || '')
    ? `<a class="${cls}" href="/team/${esc(i.uid)}" aria-label="${esc(i.name)}, ${esc(i.role)}. View profile">${inner}</a>`
    : `<div class="${cls}">${inner}</div>`;
}

function pagerHTML(total) {
  const pages = Math.ceil(total / PAGE_SIZE);
  if (pages <= 1) return '';
  const nums = [], from = Math.max(1, Math.min(pageNo - 2, pages - 4)), to = Math.min(pages, from + 4);
  for (let p = from; p <= to; p++) nums.push(`<button type="button" class="sd-pg" data-page="${p}" ${p === pageNo ? 'aria-current="page"' : ''} aria-label="Page ${p}">${p}</button>`);
  return `<button type="button" class="sd-pg" data-page="${pageNo - 1}" aria-label="Previous page" ${pageNo === 1 ? 'disabled' : ''}>‹</button>${nums.join('')}<button type="button" class="sd-pg" data-page="${pageNo + 1}" aria-label="Next page" ${pageNo === pages ? 'disabled' : ''}>›</button>`;
}

function updateList() {
  const list = filtered(), pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  pageNo = Math.min(Math.max(1, pageNo), pages);
  const slice = list.slice((pageNo - 1) * PAGE_SIZE, pageNo * PAGE_SIZE), grid = $('#sd-grid');
  if (!grid) return;
  grid.innerHTML = slice.map(card).join('') || `<div class="empty">${viewItems().length ? 'No staff match your search or filter.' : 'Nobody has been published in this department yet.'}</div>`;
  $('#sd-count').textContent = list.length ? `Showing ${(pageNo - 1) * PAGE_SIZE + 1}–${(pageNo - 1) * PAGE_SIZE + slice.length} of ${list.length}` : 'No results';
  $('#sd-pager').innerHTML = pagerHTML(list.length);
}

function directoryHTML() {
  const roles = [...new Set(viewItems().map(i => i.role))].sort();
  return `<section class="sd-directory" aria-label="${esc(def()[1])} directory"><div class="sd-tools"><div class="sd-search"><label class="visually-hidden" for="sd-q">Search staff</label><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input id="sd-q" type="search" placeholder="Search staff…" value="${esc(q)}" maxlength="60" autocomplete="off"></div>${roles.length > 1 ? `<div class="sd-role-filter"><label class="visually-hidden" for="sd-role">Filter by role</label><select id="sd-role"><option value="">All roles</option>${roles.map(r => `<option value="${esc(r)}"${r === role ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select></div>` : ''}</div><div class="sd-grid" id="sd-grid"></div><div class="sd-foot"><p class="sd-count" id="sd-count" role="status" aria-live="polite"></p><nav class="sd-pager" id="sd-pager" aria-label="Pagination"></nav></div></section>`;
}

function overviewHTML() {
  const c = counts, mgmt = data.items.filter(i => i.dept === 'management');
  const featured = (mgmt.length ? mgmt : data.items).slice(0, 4);
  const tile = (n, l) => `<div class="sd-stat"><strong>${n}</strong><span>${l}</span></div>`;
  return `<section class="sd-intro"><p>Pinoy Legends is built by a small, dedicated team of developers, moderators, managers and creators. This page lists the people who are officially part of it.</p><div class="sd-stats">${tile(data.total, 'Team members')}${tile(c.management, 'Management')}${tile(c.development, 'Development')}${tile(c.moderation, 'Moderation')}${tile(c.creators, 'Creators')}</div></section>
  ${featured.length ? `<section aria-labelledby="sd-feat"><div class="card-heading"><h3 id="sd-feat">Featured members</h3></div><div class="sd-grid sd-featured">${featured.map(card).join('')}</div></section>` : ''}
  <section aria-labelledby="sd-depts"><div class="card-heading"><h3 id="sd-depts">Departments</h3></div><div class="sd-depts">${VIEWS.filter(v => v[2]).map(v => { const names = [...new Set(data.items.filter(i => i.dept === v[2]).map(i => i.role))]; return `<button type="button" class="sd-dept" data-view="${v[0]}">${icon(v[0])}<span class="sd-dept-t"><strong>${v[1]}</strong><small>${c[v[2]]} ${c[v[2]] === 1 ? 'member' : 'members'}</small></span><span class="sd-dept-d">${esc(v[3])}</span>${names.length ? `<span class="sd-dept-r">${names.map(esc).join(' · ')}</span>` : ''}</button>`; }).join('')}</div></section>
  <div class="card-heading sd-all"><h3>All team members</h3></div>`;
}

function render() {
  if (error) { main.innerHTML = `<section class="card wide-text"><h1>Staff directory</h1><p>${esc(error)}</p><button type="button" class="secondary" id="sd-retry">Try again</button></section>`; return; }
  if (!data) { main.innerHTML = '<p class="loading" role="status">Loading the team…</p>'; return; }
  const tabs = VIEWS.map(v => `<button type="button" role="tab" id="sd-tab-${v[0]}" class="sd-tab" data-view="${v[0]}" aria-selected="${v[0] === view}" aria-controls="sd-panel" tabindex="${v[0] === view ? 0 : -1}">${icon(v[0])}<span>${v[1]}</span><b>${v[2] ? counts[v[2]] : data.total}</b></button>`).join('');
  main.innerHTML = `<section class="sd-hero"><p class="eyebrow">The people behind the project</p><h1>Staff <span>Directory</span></h1><p class="sd-sub">Meet the dedicated team behind Pinoy Legends. <em>Building a stronger community together.</em></p></section>
  <div class="sd-tabs" role="tablist" aria-label="Staff departments">${tabs}</div>
  <div id="sd-panel" role="tabpanel" aria-labelledby="sd-tab-${view}" class="sd-panel">${data.total ? `${view === 'overview' ? overviewHTML() : `<p class="sd-view-desc">${esc(def()[3])}</p>`}${directoryHTML()}` : '<div class="empty">The team roster has not been published yet.</div>'}</div>`;
  const strip = $('.sd-tabs'), cur = $('.sd-tab[aria-selected="true"]');
  if (strip && cur) strip.scrollLeft = Math.max(0, cur.offsetLeft - (strip.clientWidth - cur.offsetWidth) / 2);
  if (data.total) updateList();
}

function go(v, focusTab) {
  view = v; q = ''; role = ''; pageNo = 1;
  history.replaceState(null, '', v === 'overview' ? location.pathname : '#' + v);
  render();
  if (focusTab) $('#sd-tab-' + v)?.focus();
}

async function load() {
  try { data = await request('/api/staff'); if (!Array.isArray(data?.items)) data = {items: []}; tally(); error = ''; loadedAt = Date.now(); }
  catch (e) { error = e.message || 'The team could not be loaded.'; }
  render();
}

main.addEventListener('click', e => {
  const t = e.target.closest('[data-view],[data-page],#sd-retry');
  if (!t) return;
  if (t.id === 'sd-retry') { error = ''; render(); load(); return; }
  if (t.dataset.view) { go(t.dataset.view, t.classList.contains('sd-tab')); return; }
  if (t.dataset.page) { pageNo = Number(t.dataset.page) || 1; updateList(); $('#sd-grid')?.scrollIntoView({block: 'nearest'}); }
});
main.addEventListener('input', e => { if (e.target.id === 'sd-q') { q = e.target.value; pageNo = 1; updateList(); } });
main.addEventListener('change', e => { if (e.target.id === 'sd-role') { role = e.target.value; pageNo = 1; updateList(); } });
main.addEventListener('keydown', e => {
  const tab = e.target.closest?.('.sd-tab');
  if (!tab || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const ids = VIEWS.map(v => v[0]);
  let i = ids.indexOf(tab.dataset.view);
  i = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length;
  go(ids[i], true);
});
main.addEventListener('error', e => { const i = e.target; if (i.tagName === 'IMG' && !i.dataset.fb) { i.dataset.fb = '1'; i.src = FALLBACK; } }, true);
window.addEventListener('hashchange', () => { const v = fromHash(); if (v !== view) { view = v; q = ''; role = ''; pageNo = 1; render(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - loadedAt > 60000) load(); });
render();
load();
