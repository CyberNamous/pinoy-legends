/*
 * Seasonal banner scheduler. Pure functions: no DOM, no network, no globals, so it is unit-testable in Node.
 * All dates are the VISITOR'S LOCAL calendar dates (device clock + device timezone). Nothing is hardcoded to Asia/Manila.
 * Day arithmetic runs on whole "day numbers" derived from the local Y-M-D, so DST shifts and leap years cannot skew windows.
 */

const MS_DAY = 86400000;

/** Whole-day index for a local calendar date (month is 1-12). Timezone/DST independent. */
export const dayNumber = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / MS_DAY);
const fromDayNumber = n => { const t = new Date(n * MS_DAY); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; };
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Day number of the celebration in a given year, or null if the rule is invalid. */
export function celebrationDay(rule, year) {
  if (!rule || !Number.isInteger(rule.month) || rule.month < 1 || rule.month > 12) return null;
  const last = daysInMonth(year, rule.month);
  if (Number.isInteger(rule.day)) return dayNumber(year, rule.month, Math.min(rule.day, last)); // Feb 29 clamps to Feb 28 in common years
  if (Number.isInteger(rule.weekday) && Number.isInteger(rule.nthWeekday)) {
    const wd = n => (((n + 4) % 7) + 7) % 7;
    if (rule.nthWeekday < 0) {                                // last <weekday> of the month
      const lastDay = dayNumber(year, rule.month, last);
      return lastDay - ((wd(lastDay) - rule.weekday + 7) % 7);
    }
    const first = dayNumber(year, rule.month, 1);             // 1st..4th <weekday>
    return first + ((rule.weekday - wd(first) + 7) % 7) + (rule.nthWeekday - 1) * 7;
  }
  return null;
}

/** Local-midnight Date for a day number, built with local constructor fields so it is correct in the visitor's timezone. */
export function localMidnight(n) { const { y, m, d } = fromDayNumber(n); return new Date(y, m - 1, d, 0, 0, 0, 0); }

/**
 * Pick the banner for `now` (a Date). Returns null (= keep the original banner) or
 * { celebration, targetDay, state: 'countdown'|'celebrate'|'commemorate', targetDate: Date }.
 * `state` is 'countdown' before the celebration day when countdown is enabled, 'celebrate' on the day (countdown
 * occasions), 'commemorate' for occasions without a countdown.
 */
export function resolveSeasonalBanner(now, celebrations) {
  if (!(now instanceof Date) || Number.isNaN(+now) || !Array.isArray(celebrations)) return null;
  const today = dayNumber(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const year = now.getFullYear();
  const hits = [];
  for (const c of celebrations) {
    if (!c || !c.id) continue;
    for (let y = year - 1; y <= year + 1; y++) {            // covers Dec -> Jan wrap in both directions
      const target = celebrationDay(c.date, y);
      if (target === null) continue;
      const start = target - (c.daysBefore || 0), end = target + (c.daysAfter || 0);
      if (today >= start && today <= end) hits.push({ c, target });
    }
  }
  if (!hits.length) return null;
  hits.sort((a, b) =>
    (b.c.priority || 0) - (a.c.priority || 0) ||
    Math.abs(a.target - today) - Math.abs(b.target - today) ||
    (a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0));
  const { c, target } = hits[0];
  const state = !c.countdown ? 'commemorate' : today < target ? 'countdown' : 'celebrate';
  return { celebration: c, targetDay: target, state, targetDate: localMidnight(target) };
}

/** Remaining time to `targetDate`, clamped so it never goes negative. done=true once the date has arrived. */
export function remaining(targetDate, now) {
  const ms = Math.max(0, +targetDate - +now);
  const s = Math.floor(ms / 1000);
  return { done: ms === 0, days: Math.floor(s / 86400), hours: Math.floor((s % 86400) / 3600), minutes: Math.floor((s % 3600) / 60), seconds: s % 60 };
}

/**
 * Testing hook. Parses "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm[:ss]" (local time) from the query string. Strict: anything
 * else is ignored (returns null), and the year must be 2000-2100. A date-only value previews at 12:00 local so a
 * countdown shows realistic hours. Affects only the viewer's own page — nothing is stored or sent anywhere.
 */
export function parseOverride(search, param) {
  let raw; try { raw = new URLSearchParams(search).get(param); } catch { return null; }
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(raw || '');
  if (!m) return null;
  const [y, mo, d, h = 12, mi = 0, s = 0] = m.slice(1).map(v => (v === undefined ? undefined : Number(v)));
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo) || h > 23 || mi > 59 || s > 59) return null;
  return new Date(y, mo - 1, d, h, mi, s, 0);
}
