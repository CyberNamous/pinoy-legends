// Public Staff directory. Everything returned here is public by design: display name, public role title,
// department, public member ID (UID, already shown on team profiles) and an avatar URL. Discord IDs are used server-side
// only as the canonical dedupe key; they, admin permissions, suspension flags, login times and internal admin labels
// are never included in the response.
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

// Discord IDs are the canonical staff key. They are only used inside this function to deduplicate and join;
// they are never copied into the response.
const DISCORD_ID = /^\d{15,22}$/;
const normId = v => { const s = String(v ?? '').trim(); return DISCORD_ID.test(s) ? s : ''; };
// "CM | Sib", "[CM] Sib" and "Sib" all describe the same person; used only to attach manual roster rows (which carry
// no Discord ID) to an account, never to merge two different Discord IDs.
const aliasKeys = name => {
  const full = String(name || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!full) return [];
  const bare = full.replace(/^(?:\[[^\]]*\]|\([^)]*\))\s*/, '').replace(/^[^|]{1,24}\|\s*/, '').trim();
  return [...new Set([full, bare].filter(Boolean))];
};
const PLACEHOLDER_NAME = 'Team Member';

export async function buildDirectory(env) {
  const withPreset = await presetColumn(env), P = withPreset ? ',u.avatar_preset' : '';
  const owner = normId(env.OWNER_DISCORD_ID);
  const [settingsRows, ownerRow, adminRows, rosterRows] = await Promise.all([
    env.DB.prepare("SELECT key,value FROM settings WHERE key IN ('owner_name','owner_label')").all(),
    env.DB.prepare(`SELECT u.uid,u.username${P} FROM users u WHERE u.discord_id=?`).bind(owner).first(),
    // One row per admins.discord_id. LEFT JOIN keeps Owner-linked IDs that have not logged into the website yet (u.* is NULL).
    env.DB.prepare(`SELECT a.discord_id,a.display_name,a.role_label,u.discord_id AS user_id,u.uid,u.username${P} FROM admins a LEFT JOIN users u ON u.discord_id=a.discord_id WHERE a.suspended=0`).all(),
    env.DB.prepare('SELECT id,name,role,image_key,sort_order FROM staff WHERE visible=1 ORDER BY sort_order,id').all()
  ]);
  const cfg = Object.fromEntries(settingsRows.results.map(r => [r.key, r.value]));
  const roster = rosterRows.results.filter(r => r.name && r.role && !isExcludedTitle(r.role));

  // ---- 1. Accounts, keyed by normalized Discord ID --------------------------------------------------------------
  const byId = new Map();
  const upsert = (did, rec) => {
    const cur = byId.get(did);
    if (!cur) { byId.set(did, rec); return; }
    // Same Discord ID seen twice: one record, the highest (lowest rank number) classification wins; missing profile data is filled in.
    const best = rec.rank < cur.rank ? rec : cur, other = best === rec ? cur : rec;
    best.uid = best.uid || other.uid;
    best.preset = best.preset || other.preset;
    best.hasAccount = best.hasAccount || other.hasAccount;
    best.nameSet = best.nameSet || other.nameSet;
    if (!best.nameSet && other.nameSet) best.name = other.name;
    other.aliases.forEach(k => best.aliases.add(k));
    byId.set(did, best);
  };
  const account = (did, displayName, fallbackName, role, row, isOwner) => {
    const label = String(displayName || fallbackName || '').trim().slice(0, 60);
    const uid = validUid(row?.uid) ? row.uid : null;
    const aliases = new Set([...aliasKeys(displayName), ...aliasKeys(row?.username)]);
    upsert(did, {
      name: label || PLACEHOLDER_NAME, nameSet: !!label, role, dept: isOwner ? 'management' : departmentOf(role),
      uid, preset: row?.avatar_preset || '', owner: !!isOwner, rank: rankOf(role, isOwner),
      // No website account yet (never logged in): render a clean placeholder card, nothing invented.
      hasAccount: !!(row && (row.user_id || row.uid || row.username)), aliases, order: -1
    });
  };

  const ownerLabel = TEAM_LABELS.includes(cfg.owner_label) ? cfg.owner_label : 'Owner';
  if (owner && (ownerRow || cfg.owner_name)) account(owner, cfg.owner_name, ownerRow?.username, ownerLabel, ownerRow, true);
  for (const a of adminRows.results) {
    const did = normId(a.discord_id);
    if (!did || did === owner) continue; // invalid IDs never listed; the Owner is handled above and cannot be overridden
    account(did, a.display_name, a.username, TEAM_LABELS.includes(a.role_label) ? a.role_label : 'Staff', a, false);
  }

  // alias -> the single Discord ID that claims it (ambiguous aliases are never merged)
  const aliasOwner = new Map();
  for (const [did, rec] of byId) for (const k of rec.aliases) aliasOwner.set(k, aliasOwner.has(k) && aliasOwner.get(k) !== did ? null : did);

  // ---- 2. Manual roster rows (no Discord ID): attach to an account when it is the same person, else roster-only ----
  const rosterOnly = new Map();
  for (const r of roster) {
    const name = String(r.name).trim().slice(0, 60), role = String(r.role).trim().slice(0, 60);
    const image = IMG_KEY.test(r.image_key || '') ? '/media/' + r.image_key : '';
    const keys = aliasKeys(name), rank = rankOf(role, false);
    const claim = new Set(keys.map(k => aliasOwner.get(k)).filter(v => v !== undefined));
    const did = claim.size === 1 ? [...claim][0] : null;
    if (did) {
      const rec = byId.get(did);
      if (image && !rec.image) rec.image = image;
      if (!rec.owner && rank < rec.rank) { rec.role = role; rec.rank = rank; rec.dept = departmentOf(role); } // authoritative (higher) classification
      continue;
    }
    const k = keys[keys.length - 1] || name.toLowerCase(), cur = rosterOnly.get(k);
    if (!cur || rank < cur.rank || (rank === cur.rank && r.sort_order < cur.order)) {
      rosterOnly.set(k, {name, nameSet: true, role, dept: departmentOf(role), uid: null, preset: '', image, owner: false, rank, hasAccount: false, roster: true, order: r.sort_order});
    }
  }

  // ---- 3. Public items ------------------------------------------------------------------------------------------
  const FALLBACK_IMG = FALLBACK;
  const all = [...byId.values(), ...rosterOnly.values()].map(rec => ({
    name: rec.name, role: rec.role, dept: rec.dept, uid: rec.uid, owner: rec.owner, rank: rec.rank, order: rec.order,
    placeholder: !rec.roster && !rec.hasAccount,
    avatar: presetUrl(rec.preset) || rec.image || (rec.uid ? '/team-avatar/' + rec.uid : FALLBACK_IMG)
  }));
  const deptOrder = {management: 0, development: 1, moderation: 2, creators: 3, other: 4};
  all.sort((a, b) => deptOrder[a.dept] - deptOrder[b.dept] || a.rank - b.rank || a.order - b.order || a.name.localeCompare(b.name));
  const items = all.slice(0, 500).map(({rank, order, ...pub}, i) => ({id: 's' + i, ...pub}));
  // Counts come from exactly the list that is returned, so tabs and "Showing X–Y of Z" can never disagree.
  const counts = {management: 0, development: 0, moderation: 0, creators: 0, other: 0};
  for (const i of items) counts[i.dept]++;
  return {total: items.length, counts, items};
}

export async function staffDirectory(env) {
  const res = new Response(JSON.stringify(await buildDirectory(env)), {headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60'}});
  return res;
}
