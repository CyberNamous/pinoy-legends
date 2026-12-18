// Public Staff directory. Everything returned here is public by design: display name, public role title,
// department, public member ID (UID, already shown on team profiles) and an avatar URL. Discord IDs, admin
// permissions, suspension flags, login times and internal admin labels are never selected into the response.
import {TEAM_LABELS, validUid} from './members.js';
import {presetUrl} from './presets.js';

const FALLBACK = '/team-avatar/PL000000000000';
const IMG_KEY = /^img\/[a-f0-9-]{36}\.webp$/;
// Rank 4 (VIP / Contributor) and ordinary members are never part of the directory, even if someone typed such a title into the manual roster.
const EXCLUDED = /\b(vip|contributors?|noted|members?)\b/i;

export function departmentOf(role) {
  const s = String(role || '').toLowerCase();
  if (/content\s*creator|influencer|\bcreators?\b/.test(s)) return 'creators';
  if (/\bdevelop(er|ers)\b|\bdev\b|programmer|engineer/.test(s)) return 'development';
  if (/\bmoderator|\bmod\b/.test(s)) return 'moderation';
  if (/\bowner\b|\bfounder\b|community manager|administrator|\badmin\b|head of staff/.test(s)) return 'management';
  return 'other';
}
export function isExcludedTitle(role) { return EXCLUDED.test(String(role || '')); }
export function rankOf(role, owner) {
  if (owner) return 0;
  const s = String(role || '').toLowerCase();
  const order = ['founder', 'head of staff', 'community manager', 'administrator', 'developer', 'moderator', 'content creator', 'influencer'];
  const i = order.findIndex(k => s.includes(k));
  return i === -1 ? 20 : i + 1;
}

// Is users.avatar_preset present yet? Checked lazily so the page keeps working before the migration is applied.
let col = {ok: false, at: 0};
export async function presetColumn(env) {
  if (col.ok || Date.now() - col.at < 30000) return col.ok;
  try { await env.DB.prepare('SELECT avatar_preset FROM users LIMIT 1').first(); col = {ok: true, at: Date.now()}; }
  catch { col = {ok: false, at: Date.now()}; }
  return col.ok;
}

export async function buildDirectory(env) {
  const withPreset = await presetColumn(env), P = withPreset ? ',u.avatar_preset' : '';
  const owner = env.OWNER_DISCORD_ID;
  const [settingsRows, ownerRow, adminRows, rosterRows] = await Promise.all([
    env.DB.prepare("SELECT key,value FROM settings WHERE key IN ('owner_name','owner_label')").all(),
    env.DB.prepare(`SELECT u.uid,u.username${P} FROM users u WHERE u.discord_id=?`).bind(owner).first(),
    env.DB.prepare(`SELECT a.display_name,a.role_label,u.uid,u.username${P} FROM admins a LEFT JOIN users u ON u.discord_id=a.discord_id WHERE a.suspended=0 AND a.discord_id!=?`).bind(owner).all(),
    env.DB.prepare('SELECT id,name,role,image_key,sort_order FROM staff WHERE visible=1 ORDER BY sort_order,id').all()
  ]);
  const cfg = Object.fromEntries(settingsRows.results.map(r => [r.key, r.value]));
  const roster = rosterRows.results.filter(r => r.name && r.role && !isExcludedTitle(r.role));
  const rosterImage = new Map(), items = [], seen = new Set();
  for (const r of roster) if (IMG_KEY.test(r.image_key || '')) rosterImage.set(String(r.name).trim().toLowerCase(), '/media/' + r.image_key);

  const account = (name, role, row, isOwner) => {
    name = String(name || '').trim().slice(0, 60);
    if (!name) return;
    const uid = validUid(row?.uid) ? row.uid : null;
    const avatar = presetUrl(row?.avatar_preset) || rosterImage.get(name.toLowerCase()) || (uid ? '/team-avatar/' + uid : FALLBACK);
    seen.add(name.toLowerCase());
    items.push({id: uid || 'a' + items.length, name, role, dept: isOwner ? 'management' : departmentOf(role), uid, avatar, owner: !!isOwner, rank: rankOf(role, isOwner), order: -1});
  };

  const ownerLabel = TEAM_LABELS.includes(cfg.owner_label) ? cfg.owner_label : 'Owner';
  if (ownerRow || cfg.owner_name) account(cfg.owner_name || ownerRow?.username, ownerLabel, ownerRow, true);
  for (const a of adminRows.results) account(a.display_name || a.username, TEAM_LABELS.includes(a.role_label) ? a.role_label : 'Staff', a, false);
  // Manual roster rows (Admin panel → Staff). They stay visible exactly as before and are the only source of Creators.
  for (const r of roster) {
    const name = String(r.name).trim().slice(0, 60), role = String(r.role).trim().slice(0, 60);
    if (seen.has(name.toLowerCase())) continue; // already listed through a real account
    items.push({id: 'm' + r.id, name, role, dept: departmentOf(role), uid: null, avatar: IMG_KEY.test(r.image_key || '') ? '/media/' + r.image_key : FALLBACK, owner: false, rank: rankOf(role, false), order: r.sort_order});
  }
  const deptOrder = {management: 0, development: 1, moderation: 2, creators: 3, other: 4};
  items.sort((a, b) => deptOrder[a.dept] - deptOrder[b.dept] || a.rank - b.rank || a.order - b.order || a.name.localeCompare(b.name));
  const counts = {management: 0, development: 0, moderation: 0, creators: 0, other: 0};
  for (const i of items) counts[i.dept]++;
  return {total: items.length, counts, items: items.slice(0, 500).map(({rank, order, ...pub}) => pub)};
}

export async function staffDirectory(env) {
  const res = new Response(JSON.stringify(await buildDirectory(env)), {headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60'}});
  return res;
}
