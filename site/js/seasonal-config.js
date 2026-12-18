/*
 * Pinoy Legends — seasonal banner calendar (THE ONLY FILE TO EDIT to add/retune an occasion).
 *
 * The scheduler (seasonal-calendar.js) is generic: it reads this list and never mentions a celebration by name.
 * To add an occasion, append one object below (and drop its art in site/seasonal/ — served at /seasonal/<id>.svg). No scheduler changes.
 *
 * Fields
 *   id            unique slug; also the art file name (/seasonal/<id>.svg unless `art` is given)
 *   date          when the celebration actually falls, every year. One of:
 *                   { month: 1-12, day: 1-31 }                       fixed date (Feb 29 clamps to Feb 28 in common years)
 *                   { month: 8, nthWeekday: -1, weekday: 1 }         movable: nthWeekday -1 = last, 1..4 = first..fourth; weekday 0=Sun..6=Sat
 *   daysBefore    display window opens this many calendar days BEFORE `date` (window = [date-daysBefore, date+daysAfter])
 *   daysAfter     window stays open this many days AFTER `date` (0 = ends on the celebration day itself)
 *   priority      higher wins when windows overlap. Ties go to the occasion whose date is soonest, then to `id` (alphabetical).
 *   countdown     true = show a live days/hours/minutes/seconds countdown to 00:00 on `date` (visitor's local time)
 *   theme         accent colours used by seasonal.css (--sb-accent / --sb-accent-2 / --sb-glow)
 *   copy          all visible text. `countdown` copy is used before the date, `celebrate` on the day itself.
 *
 * Overlap rule (documented, deterministic — no randomness, no rotation):
 *   1. every occasion whose window contains today's local date is a candidate;
 *   2. highest `priority` wins; 3. tie → nearest celebration date; 4. tie → id.
 * Resulting December/January sequence with the priorities below:
 *   Dec 15–25 Christmas · Dec 26–28 original · Dec 29–30 Rizal Day · Dec 31 New Year countdown · Jan 1 New Year celebration
 *   · Jan 2 onward original. The windows no longer overlap; if they ever do, Rizal Day (75) outranks New Year (70).
 */

export const SEASONAL_SETTINGS = {
  enabled: true,                 // master switch; false = always the original banner
  allowDateOverride: false,      // production default OFF. true = the ?seasonal_date=YYYY-MM-DD preview works on every host (see SEASONAL_BANNERS.md)
  overrideHosts: ['localhost', '127.0.0.1', '[::1]'],   // hosts where the preview hook is always allowed (local verification only)
  overrideParam: 'seasonal_date',
  assetBase: '/seasonal/',
  stylesheet: '/css/seasonal.css'
};

export const SEASONAL_CELEBRATIONS = [
  {
    id: 'new-year', priority: 70, countdown: true,
    date: { month: 1, day: 1 }, daysBefore: 1, daysAfter: 0,                      // Dec 31 - Jan 1
    theme: { accent: '#fde68a', accent2: '#eab308', glow: '253 230 138' },
    copy: {
      kicker: 'Bagong Taon', title: 'Manigong Bagong Taon!',
      message: 'A bright new year of legends begins. Thank you for being part of Pinoy Legends.',
      countdownLabel: 'New Year begins in',
      celebrateTitle: 'Manigong Bagong Taon!', celebrateMessage: 'Happy New Year, Pinoy Legends. Here is to a great year ahead.',
      alt: 'Fireworks bursting in gold over a night skyline to welcome the New Year'
    }
  },
  {
    id: 'valentines', priority: 50, countdown: false,
    date: { month: 2, day: 14 }, daysBefore: 3, daysAfter: 0,
    theme: { accent: '#fda4af', accent2: '#e11d48', glow: '244 63 94' },
    copy: {
      kicker: 'Araw ng mga Puso', title: 'Happy Hearts Day',
      message: 'Share the love with your squad, your friends and the whole community.',
      alt: 'Hearts and sampaguita garlands in rose and gold for Valentine\u2019s Day'
    }
  },
  {
    id: 'araw-ng-kagitingan', priority: 50, countdown: false,
    date: { month: 4, day: 9 }, daysBefore: 3, daysAfter: 0,
    theme: { accent: '#fde68a', accent2: '#ce1126', glow: '206 17 38' },
    copy: {
      kicker: 'Araw ng Kagitingan', title: 'Day of Valor',
      message: 'We honor the courage of Filipino soldiers at Bataan and Corregidor.',
      alt: 'The Philippine flag over the mountain ridges of Bataan with a laurel wreath, honoring the Day of Valor'
    }
  },
  {
    id: 'labor-day', priority: 50, countdown: false,
    date: { month: 5, day: 1 }, daysBefore: 3, daysAfter: 0,
    theme: { accent: '#fcd34d', accent2: '#f59e0b', glow: '245 158 11' },
    copy: {
      kicker: 'Araw ng Paggawa', title: 'Salute to Filipino Workers',
      message: 'Thank you to everyone who builds, serves and keeps the nation moving.',
      alt: 'Filipino workers in hard hats beside a rising crane and a gear at sunrise for Labor Day'
    }
  },
  {
    id: 'independence-day', priority: 60, countdown: true,
    date: { month: 6, day: 12 }, daysBefore: 3, daysAfter: 0,
    theme: { accent: '#fcd116', accent2: '#ce1126', glow: '252 209 22' },
    copy: {
      kicker: 'Araw ng Kalayaan', title: 'Mabuhay ang Pilipinas!',
      message: 'Celebrating Philippine Independence Day and the freedom we share.',
      countdownLabel: 'Independence Day in',
      celebrateTitle: 'Mabuhay ang Pilipinas!', celebrateMessage: 'Happy Independence Day. Proudly Filipino, today and every day.',
      alt: 'The Philippine flag with its golden sun and three stars waving under rays of light'
    }
  },
  {
    id: 'national-heroes-day', priority: 50, countdown: false,
    date: { month: 8, nthWeekday: -1, weekday: 1 }, daysBefore: 3, daysAfter: 0,   // last Monday of August
    theme: { accent: '#e7d3a1', accent2: '#b08d57', glow: '176 141 87' },
    copy: {
      kicker: 'Araw ng mga Bayani', title: 'National Heroes Day',
      message: 'Honoring the Filipino heroes, known and unsung, who gave so much for our country.',
      alt: 'A monument column with a laurel wreath and the sun and stars emblem honoring Filipino heroes'
    }
  },
  {
    id: 'bonifacio-day', priority: 50, countdown: false,
    date: { month: 11, day: 30 }, daysBefore: 3, daysAfter: 0,
    theme: { accent: '#fecaca', accent2: '#b91c1c', glow: '185 28 28' },
    copy: {
      kicker: 'Araw ni Gat Andres Bonifacio', title: 'Bonifacio Day',
      message: 'Remembering the Supremo and the Katipunan\u2019s courageous fight for freedom.',
      alt: 'Red Katipunan banners marked with a white K above crossed bolos in a historical tribute to Andres Bonifacio'
    }
  },
  {
    id: 'christmas', priority: 90, countdown: true,
    date: { month: 12, day: 25 }, daysBefore: 10, daysAfter: 0,                    // fixed Dec 15 start
    theme: { accent: '#fde047', accent2: '#dc2626', glow: '250 204 21' },
    copy: {
      kicker: 'Ang Pasko ay Sumapit', title: 'Maligayang Pasko!',
      message: 'Parols are lit and the season is here. Warm wishes from the Pinoy Legends community.',
      countdownLabel: 'Christmas Day in',
      celebrateTitle: 'Maligayang Pasko!', celebrateMessage: 'Merry Christmas, Pinoy Legends. Enjoy the day with the people you love.',
      alt: 'Glowing Filipino parol star lanterns and warm string lights for Christmas'
    }
  },
  {
    id: 'rizal-day', priority: 75, countdown: false,
    date: { month: 12, day: 30 }, daysBefore: 1, daysAfter: 0,                    // Dec 29 - Dec 30
    theme: { accent: '#bae6fd', accent2: '#7dd3fc', glow: '125 211 252' },
    copy: {
      kicker: 'Araw ni Rizal', title: 'Rizal Day',
      message: 'Remembering Dr. Jos\u00e9 Rizal and the legacy he left to the Filipino people.',
      alt: 'The Rizal Monument at dawn beside a quill and an open book, reflecting on Jos\u00e9 Rizal\u2019s legacy'
    }
  }
];
