import { dateToDay, dayOfWeek } from './attributes';

/** Day index of `targetDow` (0=Sun..6=Sat) in the Mon-Sun week containing the given date */
export function weekDay(year: number, month: number, day: number, targetDow: number): number {
  const d = dateToDay(year, month, day);
  const dow = dayOfWeek(d); // 0 Sun .. 6 Sat
  const monday = d - ((dow + 6) % 7);
  const offset = targetDow === 0 ? 6 : targetDow - 1;
  return monday + offset;
}
export interface SeasonCalendar {
  year: number;
  seasonStart: number;      // 1 July
  seasonEnd: number;        // 30 June next year
  transferWindows: [number, number][];
  winterBreak: Record<string, [number, number]>; // nation -> [from, to] inclusive days without league
  leagueStart: Record<string, number>;
  leagueEnd: Record<string, number>;
  leagueMidweeks: Record<string, number[]>; // midweek league rounds, used in this order when weekends run out
  extraLeagueDays: Record<string, number[]>; // e.g. Boxing Day
  ucl: { md: number[]; po: [number, number]; r16: [number, number]; qf: [number, number]; sf: [number, number]; final: number };
  uel: { md: number[]; po: [number, number]; r16: [number, number]; qf: [number, number]; sf: [number, number]; final: number };
  uecl: { md: number[]; po: [number, number]; r16: [number, number]; qf: [number, number]; sf: [number, number]; final: number };
  uefaSuperCup: number;
  cups: Record<string, number[]>; // cup id -> stage days (first legs); second legs are computed
  cups2: Record<string, (number | null)[]>; // second-leg days where applicable
  supercups: Record<string, number[]>;
  busyDays: Set<number>; // days with international matches (no club football)
}

const calendars = new Map<number, SeasonCalendar>();
/** The calendar for the season starting in `year` (shared: treat as read-only). */
export function buildCalendar(year: number): SeasonCalendar {
  let cal = calendars.get(year);
  if (!cal) calendars.set(year, cal = makeCalendar(year));
  return cal;
}

/**
 * Every season is 2026/27 moved by whole weeks (only bank holidays, winter breaks and transfer windows go by date),
 * so the gaps between rounds are the same every year and a clash-free 2026/27 means clash-free seasons for good.
 */
function makeCalendar(year: number): SeasonCalendar {
  const Y = year, Y1 = year + 1;
  const shift = weekDay(year, 8, 15, 6) - weekDay(2026, 8, 15, 6);
  const on = (dow: number) => (y: number, m: number, d: number) => weekDay(y - year + 2026, m, d, dow) + shift;
  const sun = on(0), tue = on(2), wed = on(3), thu = on(4), sat = on(6);
  const intlWeeks = [sat(Y, 9, 5), sat(Y, 10, 10), sat(Y, 11, 14), sat(Y1, 3, 27)].map((s) => s - 5); // Mondays
  const busy = new Set<number>();
  for (const mon of intlWeeks) for (let d = mon; d < mon + 7; d++) busy.add(d);
  // Wednesdays that no cup or European round ever needs
  const spare = [wed(Y, 9, 9), wed(Y, 10, 14), wed(Y1, 3, 31), wed(Y, 11, 18)];

  // Second divisions share their top flight's dates. Those with 22 clubs, or 21 and byes, need some free Tuesdays too.
  const second = <T,>(first: Record<string, T>, more: Record<string, T> = {}) => ({ ...first, ...Object.fromEntries(Object.entries(first).map(([id, v]) => [id.replace('1', '2'), more[id.replace('1', '2')] ?? v])) });

  const cal: SeasonCalendar = {
    year: Y,
    seasonStart: dateToDay(Y, 7, 1),
    seasonEnd: dateToDay(Y1, 6, 30),
    transferWindows: [[dateToDay(Y, 7, 1), dateToDay(Y, 9, 1)], [dateToDay(Y1, 1, 1), dateToDay(Y1, 2, 2)]],
    winterBreak: {
      ENG: [dateToDay(Y, 12, 31), dateToDay(Y, 12, 31)],
      ESP: [dateToDay(Y, 12, 22), dateToDay(Y1, 1, 1)],
      GER: [dateToDay(Y, 12, 22), dateToDay(Y1, 1, 7)],
      ITA: [dateToDay(Y, 12, 29), dateToDay(Y1, 1, 1)],
      FRA: [dateToDay(Y, 12, 22), dateToDay(Y1, 1, 1)],
    },
    leagueStart: second({ ENG1: sat(Y, 8, 15), ESP1: sat(Y, 8, 15), GER1: sat(Y, 8, 22), ITA1: sat(Y, 8, 22), FRA1: sat(Y, 8, 15) }),
    leagueEnd: second({ ENG1: sun(Y1, 5, 22), ESP1: sun(Y1, 5, 22), GER1: sat(Y1, 5, 15), ITA1: sun(Y1, 5, 22), FRA1: sat(Y1, 5, 15) }),
    leagueMidweeks: second({
      ENG1: [spare[0], wed(Y, 12, 30), spare[2], spare[1], spare[3]],
      ESP1: [spare[0], spare[2], spare[1], spare[3]],
      GER1: [spare[0], spare[2]],
      ITA1: spare,
      FRA1: [spare[0], spare[1]],
    }, {
      ENG2: [spare[0], wed(Y, 12, 30), spare[2], spare[1], spare[3], tue(Y, 12, 1), tue(Y1, 2, 9), tue(Y1, 1, 12), tue(Y1, 4, 20)],
      ESP2: [spare[0], spare[2], spare[1], spare[3], tue(Y, 9, 22), tue(Y1, 2, 9), tue(Y, 8, 25), tue(Y1, 5, 11)],
    }),
    extraLeagueDays: second({ ENG1: [dateToDay(Y, 12, 26)] }),
    ucl: {
      md: [wed(Y, 9, 16), wed(Y, 9, 30), wed(Y, 10, 21), wed(Y, 11, 4), wed(Y, 11, 25), wed(Y, 12, 9), wed(Y1, 1, 20), wed(Y1, 1, 27)],
      po: [wed(Y1, 2, 17), wed(Y1, 2, 24)], r16: [wed(Y1, 3, 10), wed(Y1, 3, 17)], qf: [wed(Y1, 4, 7), wed(Y1, 4, 14)], sf: [wed(Y1, 4, 28), wed(Y1, 5, 5)], final: sat(Y1, 5, 29),
    },
    uel: {
      md: [thu(Y, 9, 16), thu(Y, 9, 30), thu(Y, 10, 21), thu(Y, 11, 4), thu(Y, 11, 25), thu(Y, 12, 9), thu(Y1, 1, 20), thu(Y1, 1, 27)],
      po: [thu(Y1, 2, 17), thu(Y1, 2, 24)], r16: [thu(Y1, 3, 10), thu(Y1, 3, 17)], qf: [thu(Y1, 4, 7), thu(Y1, 4, 14)], sf: [thu(Y1, 4, 28), thu(Y1, 5, 5)], final: wed(Y1, 5, 26),
    },
    uecl: {
      md: [thu(Y, 10, 1), thu(Y, 10, 22), thu(Y, 11, 5), thu(Y, 11, 26), thu(Y, 12, 10), thu(Y, 12, 17)],
      po: [thu(Y1, 2, 17), thu(Y1, 2, 24)], r16: [thu(Y1, 3, 10), thu(Y1, 3, 17)], qf: [thu(Y1, 4, 7), thu(Y1, 4, 14)], sf: [thu(Y1, 4, 28), thu(Y1, 5, 5)], final: wed(Y1, 6, 2),
    },
    uefaSuperCup: wed(Y, 8, 12),
    cups: {
      // England
      ENG_FAC: [sat(Y1, 1, 9), sat(Y1, 1, 30), wed(Y1, 3, 3), sat(Y1, 4, 3), sat(Y1, 4, 24), sat(Y1, 5, 15)],
      ENG_EFL: [wed(Y, 8, 26), wed(Y, 9, 23), wed(Y, 10, 28), tue(Y, 12, 15), wed(Y1, 1, 6), sun(Y1, 2, 28)],
      // Spain
      ESP_CDR: [wed(Y, 10, 28), wed(Y, 12, 2), tue(Y, 12, 15), wed(Y1, 1, 13), wed(Y1, 2, 3), wed(Y1, 3, 3), sat(Y1, 5, 1)],
      // Germany
      GER_POK: [wed(Y, 8, 19), wed(Y, 10, 28), wed(Y, 12, 2), wed(Y1, 2, 10), wed(Y1, 4, 21), sat(Y1, 5, 22)],
      // Italy
      ITA_CIT: [wed(Y, 8, 26), wed(Y, 9, 23), wed(Y, 12, 2), wed(Y1, 1, 13), wed(Y1, 3, 3), wed(Y1, 5, 12)],
      // France
      FRA_CDF: [tue(Y, 12, 15), wed(Y1, 1, 13), wed(Y1, 2, 10), wed(Y1, 3, 3), wed(Y1, 4, 21), sat(Y1, 5, 8)],
    },
    cups2: {
      ENG_FAC: [null, null, null, null, null, null],
      ENG_EFL: [null, null, null, null, wed(Y1, 2, 3), null],
      ESP_CDR: [null, null, null, null, null, wed(Y1, 4, 21), null],
      GER_POK: [null, null, null, null, null, null],
      ITA_CIT: [null, null, null, null, wed(Y1, 4, 21), null],
      FRA_CDF: [null, null, null, null, null, null],
    },
    supercups: {
      ENG_CS: [sun(Y, 8, 9)],
      GER_SC: [sat(Y, 8, 8)],
      ESP_SC: [wed(Y1, 1, 6), sun(Y1, 1, 10)],
      ITA_SC: [wed(Y1, 1, 6), sun(Y1, 1, 10)],
      FRA_TC: [wed(Y1, 1, 6)],
    },
    busyDays: busy,
  };
  return cal;
}

/** The days a league plays its rounds on: holidays, then Saturdays, then midweeks until there are enough, never on consecutive days */
export function leagueDays(cal: SeasonCalendar, leagueId: string, nation: string, rounds: number): number[] {
  const wb = cal.winterBreak[nation];
  const faWeekends = nation === 'ENG' ? cal.cups.ENG_FAC.slice(0, 2) : [];
  const saturdays: number[] = [];
  for (let d = cal.leagueStart[leagueId]; d <= cal.leagueEnd[leagueId]; d++) if (dayOfWeek(d) === 6 && !faWeekends.includes(d)) saturdays.push(d);
  const days: number[] = [];
  for (const d of [...(cal.extraLeagueDays[leagueId] ?? []), ...saturdays, ...cal.leagueMidweeks[leagueId]]) {
    if (days.length < rounds && !cal.busyDays.has(d) && !(d >= wb[0] && d <= wb[1]) && !days.some((x) => Math.abs(x - d) <= 1)) days.push(d);
  }
  return days.sort((a, b) => a - b);
}
