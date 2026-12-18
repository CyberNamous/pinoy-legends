// Built-in anime avatar presets. The ID is the file name (without .svg) in site/assets/avatars/ and is the only
// value ever stored in users.avatar_preset. Every write is checked against this list; nothing user-supplied is
// ever turned into a path.
const LIST = [
  ['avatar-01-aki', 'Aki', 'masculine'], ['avatar-02-ren', 'Ren', 'masculine'], ['avatar-03-kai', 'Kai', 'masculine'],
  ['avatar-04-haru', 'Haru', 'masculine'], ['avatar-05-sora', 'Sora', 'masculine'], ['avatar-06-jin', 'Jin', 'masculine'],
  ['avatar-07-riku', 'Riku', 'masculine'], ['avatar-08-tao', 'Tao', 'masculine'], ['avatar-09-yuki', 'Yuki', 'masculine'],
  ['avatar-10-noah', 'Noah', 'masculine'], ['avatar-11-kyo', 'Kyo', 'masculine'], ['avatar-12-eiji', 'Eiji', 'masculine'],
  ['avatar-13-mika', 'Mika', 'feminine'], ['avatar-14-yuna', 'Yuna', 'feminine'], ['avatar-15-hana', 'Hana', 'feminine'],
  ['avatar-16-aira', 'Aira', 'feminine'], ['avatar-17-mei', 'Mei', 'feminine'], ['avatar-18-luna', 'Luna', 'feminine'],
  ['avatar-19-nami', 'Nami', 'feminine'], ['avatar-20-rin', 'Rin', 'feminine'], ['avatar-21-emi', 'Emi', 'feminine'],
  ['avatar-22-suki', 'Suki', 'feminine'], ['avatar-23-kira', 'Kira', 'feminine']
];
export const AVATAR_PRESETS = LIST.map(([id, name, style]) => ({id, name, style}));
const IDS = new Set(AVATAR_PRESETS.map(p => p.id));
export const validPreset = id => typeof id === 'string' && IDS.has(id);
export const presetUrl = id => validPreset(id) ? `/assets/avatars/${id}.svg` : '';
