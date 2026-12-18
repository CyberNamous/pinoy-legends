/*
 * Seasonal banner mounting. Loaded lazily by app.js (dynamic import) so a failure here can never break the site.
 *
 * Safety model — the original homepage banner is never removed or replaced:
 *   - the original <img class="hero-art"> stays in the DOM; while a celebration is active it is only hidden
 *     (inline display:none via CSSOM) and the seasonal <figure> is inserted right after it;
 *   - the seasonal banner is mounted only AFTER its stylesheet and art have loaded successfully, so a missing/
 *     failed asset simply leaves the original banner untouched;
 *   - if the art errors later, or anything throws, the seasonal node is removed and the original is shown again;
 *   - with JavaScript off nothing here runs (the page is JS-rendered anyway and shows its <noscript> notice).
 */
import { SEASONAL_CELEBRATIONS, SEASONAL_SETTINGS } from './seasonal-config.js';
import { resolveSeasonalBanner, remaining, parseOverride } from './seasonal-calendar.js';

const loadedAt = Date.now();
const overrideAllowed = SEASONAL_SETTINGS.allowDateOverride === true || (SEASONAL_SETTINGS.overrideHosts || []).includes(location.hostname);
const override = overrideAllowed ? parseOverride(location.search, SEASONAL_SETTINGS.overrideParam) : null;   // production: ignored unless enabled in config
/** Visitor's clock, or the preview clock (override date + real elapsed time so the countdown still ticks). */
const now = () => (override ? new Date(+override + (Date.now() - loadedAt)) : new Date());

let timer = 0, token = 0, cssReady = null;
const ready = new Set();                       // art URLs that already loaded once (lets re-renders mount with no flash)
const pad = n => String(n).padStart(2, '0');

function ensureCss() {
  if (cssReady) return cssReady;
  cssReady = new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet'; link.href = SEASONAL_SETTINGS.stylesheet;
    link.onload = () => resolve(); link.onerror = () => { link.remove(); cssReady = null; reject(new Error('css')); };
    document.head.appendChild(link);
  });
  return cssReady;
}
function preload(url) {
  if (ready.has(url)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => { ready.add(url); resolve(); };
    im.onerror = () => reject(new Error('art'));
    im.src = url;
  });
}
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

function clearBanner(root) {
  clearInterval(timer); timer = 0;
  root.querySelectorAll('.seasonal-banner').forEach(n => n.remove());
  root.querySelectorAll('img.hero-art').forEach(n => { n.style.display = ''; });   // original banner back, always
}

function build(res, orig) {
  const c = res.celebration, t = c.theme || {}, copy = c.copy || {};
  const celebrating = res.state === 'celebrate';
  const fig = el('figure', 'hero-art seasonal-banner');
  fig.dataset.celebration = c.id; fig.dataset.state = res.state;
  if (t.accent) fig.style.setProperty('--sb-accent', t.accent);
  if (t.accent2) fig.style.setProperty('--sb-accent-2', t.accent2);
  if (t.glow) fig.style.setProperty('--sb-glow', t.glow);
  fig.setAttribute('role', 'group');
  fig.setAttribute('aria-label', copy.kicker ? `${copy.kicker}: ${celebrating ? copy.celebrateTitle || copy.title : copy.title}` : 'Seasonal celebration');

  const art = el('img', 'seasonal-art');
  art.src = (SEASONAL_SETTINGS.assetBase || '/seasonal/') + (c.art || c.id + '.svg');
  art.alt = copy.alt || ''; art.decoding = 'async';
  art.addEventListener('error', () => { console.warn('[seasonal] art failed after mount, restoring original banner:', art.src); clearBanner(document); }, { once: true });   // asset died after mount -> original returns
  fig.appendChild(art);

  const cap = el('figcaption', 'seasonal-caption');
  cap.appendChild(el('span', 'seasonal-rule'));
  if (copy.kicker) cap.appendChild(el('span', 'seasonal-kicker', copy.kicker));
  cap.appendChild(el('strong', 'seasonal-title', celebrating ? copy.celebrateTitle || copy.title : copy.title));
  const msg = celebrating ? copy.celebrateMessage || copy.message : copy.message;
  if (msg) cap.appendChild(el('span', 'seasonal-message', msg));
  if (res.state === 'countdown') {
    if (copy.countdownLabel) cap.appendChild(el('span', 'seasonal-count-label', copy.countdownLabel));
    const cd = el('div', 'seasonal-countdown'); cd.setAttribute('role', 'timer'); cd.setAttribute('aria-label', copy.countdownLabel || 'Countdown');
    for (const [k, label] of [['days', 'days'], ['hours', 'hrs'], ['minutes', 'min'], ['seconds', 'sec']]) {
      const u = el('span', 'seasonal-unit'); u.appendChild(el('b', null, '00')).dataset.u = k; u.appendChild(el('small', null, label)); cd.appendChild(u);
    }
    cap.appendChild(cd);
  }
  fig.appendChild(cap);
  if (override) fig.appendChild(el('span', 'seasonal-preview', 'Preview · ' + override.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })));
  return fig;
}

function paint(fig, res) {
  const r = remaining(res.targetDate, now());
  const v = { days: r.days, hours: r.hours, minutes: r.minutes, seconds: r.seconds };
  fig.querySelectorAll('[data-u]').forEach(b => { const s = b.dataset.u === 'days' ? String(v.days).padStart(2, '0') : pad(v[b.dataset.u]); if (b.textContent !== s) b.textContent = s; });
}

export function mountSeasonalBanner(root = document) {
  try {
    const my = ++token;
    clearBanner(root);
    if (!SEASONAL_SETTINGS.enabled) return;
    const slot = root.querySelector('.home-block[data-key="hero"] img.hero-art') || root.querySelector('.hero img.hero-art');
    if (!slot) return;                                                   // no hero on this page -> nothing to do
    const res = resolveSeasonalBanner(now(), SEASONAL_CELEBRATIONS);
    if (!res) return;                                                    // no celebration today -> original stays
    const url = (SEASONAL_SETTINGS.assetBase || '/seasonal/') + (res.celebration.art || res.celebration.id + '.svg');

    const mount = () => {
      if (my !== token || !slot.isConnected) return;                     // a newer render superseded this one
      const fig = build(res, slot);
      slot.after(fig); slot.style.display = 'none';
      if (res.state === 'countdown') paint(fig, res);
      timer = setInterval(() => {
        if (!fig.isConnected) { clearInterval(timer); return; }
        const n = resolveSeasonalBanner(now(), SEASONAL_CELEBRATIONS);   // also catches local-midnight rollovers while the tab is open
        if (!n || n.celebration.id !== res.celebration.id || n.state !== res.state) { mountSeasonalBanner(document); return; }
        if (res.state === 'countdown') paint(fig, res);
      }, 1000);
    };
    // both promises are already resolved on re-renders, so this mounts in a microtask (before paint) with no flash
    Promise.all([ensureCss(), preload(url)]).then(mount).catch(e => { console.warn('[seasonal] ' + (e && e.message) + ' failed to load; original banner kept:', url); });
  } catch (e) {
    try { clearBanner(root); } catch { /* ignore */ }
  }
}

document.addEventListener('visibilitychange', () => { if (!document.hidden && document.querySelector('.seasonal-banner')) mountSeasonalBanner(document); });
