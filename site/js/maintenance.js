const wrap = document.querySelector('[data-end]');
const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const PH = 'Asia/Manila';
const parse = v => (v ? Date.parse(v) : NaN);

let end = parse(wrap && wrap.dataset.end);
let start = parse(wrap && wrap.dataset.start);
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');

/* ---------- text ---------- */
function expectedText() {
  const day = d => new Intl.DateTimeFormat('en-CA', { timeZone: PH }).format(d);
  const t = new Intl.DateTimeFormat('en-GB', { timeZone: PH, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(end));
  const d = new Date(end);
  const date = day(d) === day(new Date()) ? '' : new Intl.DateTimeFormat('en-PH', { timeZone: PH, month: 'short', day: 'numeric' }).format(d) + ', ';
  return 'Expected return: ' + date + t + ' PHT';
}

const seg = {};
document.querySelectorAll('[data-seg]').forEach(el => { seg[el.dataset.seg] = el; });

function setSeg(k, v) { if (seg[k] && seg[k].textContent !== v) seg[k].textContent = v; }

/* ---------- countdown + elapsed progress (real timestamps) ---------- */
function render() {
  const hasEnd = Number.isFinite(end);
  $('maint-timer').hidden = !hasEnd;
  $('maint-open').hidden = hasEnd;
  $('maint-pill').hidden = !hasEnd;
  if (!hasEnd) return;
  const now = Date.now();
  const left = Math.max(0, Math.ceil((end - now) / 1000)); // whole seconds remaining
  const d = Math.floor(left / 86400), h = Math.floor((left % 86400) / 3600), m = Math.floor((left % 3600) / 60);
  seg.d.hidden = !d;
  setSeg('d', d ? d + 'd ' : '');
  setSeg('h', pad(h)); setSeg('m', pad(m)); setSeg('s', pad(left % 60));
  const bar = $('maint-fill').parentElement;
  const canBar = Number.isFinite(start) && end > start;
  bar.hidden = !canBar;
  if (canBar) $('maint-fill').style.width = (Math.min(1, Math.max(0, (now - start) / (end - start))) * 100).toFixed(2) + '%';
  $('maint-until').textContent = expectedText();
}

/* ---------- server state (reopen, extensions) ---------- */
async function fetchState() {
  try {
    const r = await fetch('/api/maintenance', { cache: 'no-store' });
    return r.ok ? await r.json() : null;
  } catch { return null; } // network trouble: stay on the page
}
const maintenanceStillActive = async () => { const s = await fetchState(); return !(s && s.phase !== 'active'); };

let checking = false;
async function reopenIfReady() {
  if (checking) return;
  checking = true;
  const s = await fetchState();
  if (s && s.phase !== 'active') { location.reload(); return; }
  if (s) { // an admin may have extended maintenance or edited the message
    const e = parse(s.end), st = parse(s.start);
    if (e !== end && !(Number.isNaN(e) && Number.isNaN(end))) { end = e; start = st; render(); }
    else if (st !== start && !(Number.isNaN(st) && Number.isNaN(start))) { start = st; render(); }
    const msg = $('maint-message');
    if (s.message && msg && msg.textContent !== s.message) msg.textContent = s.message;
  }
  checking = false;
}

let tickTimer = 0, lastEndCheck = 0;
function tick() {
  clearTimeout(tickTimer);
  render();
  if (Number.isFinite(end) && end - Date.now() <= 0 && Date.now() - lastEndCheck > 5000) { lastEndCheck = Date.now(); reopenIfReady(); }
  tickTimer = setTimeout(tick, 1000 - (Date.now() % 1000) + 15); // stay on the real second boundary
}
tick();

$('maint-check').addEventListener('click', async () => {
  const btn = $('maint-check'), out = $('maint-status');
  btn.disabled = true; out.textContent = 'Checking…';
  if (!(await maintenanceStillActive())) { out.textContent = 'We’re back! Reloading…'; location.reload(); return; }
  out.textContent = 'Still under maintenance. We’ll keep checking.';
  setTimeout(() => { btn.disabled = false; out.textContent = ''; }, 3000);
});

// Check again automatically, in case an admin ends or extends maintenance early
let pollTimer = setInterval(reopenIfReady, 30000);

/* ---------- character expression (calm, slow rhythm) ---------- */
const char = document.querySelector('.maint-char');
const moods = ['calm', 'smile', 'calm', 'dream'];
let moodIdx = 0, moodTimer = 0;
function nextMood() {
  moodIdx = (moodIdx + 1) % moods.length;
  if (char) char.dataset.mood = moods[moodIdx];
  moodTimer = setTimeout(nextMood, 7000 + Math.random() * 3000);
}

/* ---------- ambient particles (one rAF loop, delta-time based) ---------- */
const cv = $('maint-particles'), ctx = cv && cv.getContext && cv.getContext('2d');
let motes = [], raf = 0, last = 0, W = 0, H = 0, dpr = 1;
function sizeCanvas() {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  W = cv.clientWidth; H = cv.clientHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const n = Math.max(16, Math.min(44, Math.round((W * H) / 26000)));
  motes = Array.from({ length: n }, () => ({
    x: Math.random() * W, y: Math.random() * H, r: 1 + Math.random() * 2,
    vy: -(4 + Math.random() * 8), sway: 6 + Math.random() * 12, f: 0.2 + Math.random() * 0.3,
    ph: Math.random() * 6.28, tw: 0.4 + Math.random() * 0.5,
    c: Math.random() < 0.55 ? '253,224,110' : (Math.random() < 0.5 ? '196,181,253' : '255,255,255'),
  }));
}
function draw(t, dt) {
  ctx.clearRect(0, 0, W, H);
  for (const p of motes) {
    p.y += p.vy * dt;
    if (p.y < -10) { p.y = H + 10; p.x = Math.random() * W; }
    const x = p.x + Math.sin(t / 1000 * p.f + p.ph) * p.sway;
    const a = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(t / 1000 * p.tw + p.ph));
    ctx.fillStyle = 'rgba(' + p.c + ',' + (a * 0.18).toFixed(3) + ')';
    ctx.beginPath(); ctx.arc(x, p.y, p.r * 3.2, 0, 6.283); ctx.fill();
    ctx.fillStyle = 'rgba(' + p.c + ',' + a.toFixed(3) + ')';
    ctx.beginPath(); ctx.arc(x, p.y, p.r, 0, 6.283); ctx.fill();
  }
}
function frame(t) {
  const dt = Math.min(0.05, (t - last) / 1000 || 0); last = t;
  draw(t, dt);
  raf = requestAnimationFrame(frame);
}
function stopLoops() { cancelAnimationFrame(raf); raf = 0; clearTimeout(moodTimer); moodTimer = 0; }
function startLoops() {
  stopLoops();
  if (motion.matches || document.hidden) { if (ctx && motion.matches) { sizeCanvas(); draw(0, 0); } return; }
  if (ctx) { if (!motes.length) sizeCanvas(); last = performance.now(); raf = requestAnimationFrame(frame); }
  moodTimer = setTimeout(nextMood, 6000);
}
if (ctx) { sizeCanvas(); window.addEventListener('resize', () => { sizeCanvas(); if (motion.matches) draw(0, 0); }); }
startLoops();
document.addEventListener('visibilitychange', () => { startLoops(); if (!document.hidden) tick(); });
(motion.addEventListener ? motion.addEventListener('change', startLoops) : motion.addListener(startLoops));

/* ---------- teardown ---------- */
addEventListener('pagehide', () => { stopLoops(); clearTimeout(tickTimer); clearInterval(pollTimer); });
addEventListener('pageshow', e => { if (e.persisted) { tick(); startLoops(); clearInterval(pollTimer); pollTimer = setInterval(reopenIfReady, 30000); } });
