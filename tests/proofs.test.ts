// Invariants over finite domains, checked for every case: these are proofs, not samples.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCalendar, leagueDays, SeasonCalendar } from '../src/engine/calendar';
import { applyLeagueResult, emptyStanding, roundRobin } from '../src/engine/competitions';
import { shootoutOver } from '../src/engine/match/engine';
import { RNG } from '../src/engine/rng';
import { swissTemplate } from '../src/engine/swiss';
import { buildWorld } from '../src/engine/world';

// The Gregorian calendar repeats exactly every 400 years, so these are all the seasons there are.
const EVERY_YEAR = Array.from({ length: 400 }, (_, i) => 2026 + i);
const NATIONS: Record<string, { cups: string[]; rounds: number }> = {
  ENG: { cups: ['ENG_FAC', 'ENG_EFL', 'ENG_CS'], rounds: 38 }, ESP: { cups: ['ESP_CDR', 'ESP_SC'], rounds: 38 }, GER: { cups: ['GER_POK', 'GER_SC'], rounds: 34 },
  ITA: { cups: ['ITA_CIT', 'ITA_SC'], rounds: 38 }, FRA: { cups: ['FRA_CDF', 'FRA_TC'], rounds: 34 },
};
const cupDays = (cal: SeasonCalendar, id: string) => [...(cal.cups[id] ?? []), ...(cal.cups2[id] ?? []), ...(cal.supercups[id] ?? [])].filter((d): d is number => d !== null);
// Champions League games are split between the listed Wednesday and the Tuesday before
const euroDays = (c: SeasonCalendar, k: 'ucl' | 'uel' | 'uecl') => [...c[k].md.flatMap((d) => (k === 'ucl' ? [d - 1, d] : [d])), ...c[k].po, ...c[k].r16, ...c[k].qf, ...c[k].sf, c[k].final];

test('no club ever has two games within a day of each other, in any season', () => {
  for (const year of EVERY_YEAR) {
    const cal = buildCalendar(year);
    for (const [nation, { cups, rounds }] of Object.entries(NATIONS)) {
      const domestic = [leagueDays(cal, `${nation}1`, nation, rounds), ...cups.map((id) => cupDays(cal, id)), [cal.uefaSuperCup]];
      for (const euro of ['ucl', 'uel', 'uecl'] as const) {
        const all = [...domestic.slice(1), euroDays(cal, euro)];
        all.forEach((a, i) => all.slice(i + 1).forEach((b) => { for (const x of a) for (const y of b) assert.ok(Math.abs(x - y) > 1, `${year} ${nation} ${euro}: days ${x} and ${y}`); }));
        for (const x of domestic[0]) for (const y of euroDays(cal, euro)) assert.ok(Math.abs(x - y) > 1, `${year} ${nation}1 and ${euro}: ${x} and ${y}`);
      }
    }
  }
});

test('every league gets a day for every round, in season, two days apart and off international breaks, in any season', () => {
  for (const year of EVERY_YEAR) {
    const cal = buildCalendar(year);
    for (const [nation, { rounds }] of Object.entries(NATIONS)) {
      const days = leagueDays(cal, `${nation}1`, nation, rounds);
      assert.equal(days.length, rounds, `${year} ${nation}`);
      days.forEach((d, i) => assert.ok(d >= cal.seasonStart && d <= cal.leagueEnd[`${nation}1`] && !cal.busyDays.has(d) && (i === 0 || d - days[i - 1] > 1), `${year} ${nation} ${d}`));
    }
  }
});

test('every second division fits its season too, clear of European nights', () => {
  // a relegated cup winner plays in Europe; domestic cup ties are moved around when drawn, European ones are not
  const clubs = Object.values(buildWorld(1, 0).clubs);
  for (const year of EVERY_YEAR) {
    const cal = buildCalendar(year), europe = [cal.uefaSuperCup, ...(['ucl', 'uel', 'uecl'] as const).flatMap((k) => euroDays(cal, k))];
    for (const nation of Object.keys(NATIONS)) {
      const n = clubs.filter((c) => c.leagueId === `${nation}2`).length, rounds = 2 * (n - 1 + (n % 2));
      const days = leagueDays(cal, `${nation}2`, nation, rounds);
      assert.equal(days.length, rounds, `${year} ${nation}2`);
      days.forEach((d, i) => assert.ok(d >= cal.seasonStart && d <= cal.leagueEnd[`${nation}2`] && !cal.busyDays.has(d) && (i === 0 || d - days[i - 1] > 1) && europe.every((e) => Math.abs(e - d) > 1), `${year} ${nation}2 ${d}`));
    }
  }
});

test('cup and European rounds are in order, in season and off international breaks, in any season', () => {
  for (const year of EVERY_YEAR) {
    const cal = buildCalendar(year);
    const runs = [...Object.keys(cal.cups).map((id) => cal.cups[id].flatMap((d, i) => [d, ...(cal.cups2[id][i] ? [cal.cups2[id][i]!] : [])])), ...Object.values(cal.supercups),
      ...(['ucl', 'uel', 'uecl'] as const).map((k) => [...cal[k].md, ...cal[k].po, ...cal[k].r16, ...cal[k].qf, ...cal[k].sf, cal[k].final])];
    for (const run of runs) run.forEach((d, i) => assert.ok(d >= cal.seasonStart && d < cal.seasonEnd && !cal.busyDays.has(d) && (i === 0 || d - run[i - 1] > 2), `${year}: ${run}`));
  }
});

test('round robin: every pair meets once at each ground and everyone plays once a round', () => {
  // the RNG only relabels teams and reorders rounds within each half, neither of which affects these properties, so one draw per size covers them all
  for (let n = 2; n <= 40; n++) {
    const rounds = roundRobin(Array.from({ length: n }, (_, i) => i), new RNG(n));
    assert.equal(rounds.length, 2 * (n - 1 + (n % 2))); // an odd number of clubs takes turns sitting out
    for (const r of rounds) assert.equal(new Set(r.flat()).size, n - (n % 2));
    assert.equal(new Set(rounds.flat().map(([h, a]) => h * n + a)).size, n * (n - 1));
    for (const half of [rounds.slice(0, rounds.length / 2), rounds.slice(rounds.length / 2)]) assert.equal(new Set(half.flat().map(([h, a]) => Math.min(h, a) * n + Math.max(h, a))).size, n * (n - 1) / 2);
  }
});

test('league phase: once a matchday, never the same opponent twice, the right pots, and as many home games as away', () => {
  // the only two templates in use; teams are merely assigned to their slots
  for (const [pots, size, perPot] of [[4, 9, 2], [6, 6, 1]]) {
    const { games, matchdays } = swissTemplate(pots, size, perPot), n = pots * size, pot = (s: number) => Math.floor(s / size);
    assert.equal(matchdays, pots * perPot);
    assert.equal(new Set(games.map((g) => Math.min(g.home, g.away) * n + Math.max(g.home, g.away))).size, games.length);
    for (let md = 0; md < matchdays; md++) assert.equal(new Set(games.filter((g) => g.md === md).flatMap((g) => [g.home, g.away])).size, n);
    for (let s = 0; s < n; s++) {
      assert.equal(games.filter((g) => g.home === s).length, matchdays / 2, `slot ${s} at home`);
      for (let p = 0; p < pots; p++) {
        const at = games.filter((g) => g.home === s && pot(g.away) === p).length, away = games.filter((g) => g.away === s && pot(g.home) === p).length;
        assert.equal(at + away, perPot);
        if (perPot === 2) assert.equal(at, 1);
      }
    }
  }
});

test('a shoot-out ends exactly when the result can no longer change', () => {
  // what the rule must mean: with the kicks each side has left before the next point of comparison, can the trailing side still catch up?
  const settled = (kicks: number, a: number, b: number) => {
    const rounds = Math.max(5, Math.ceil(kicks / 2)), left = [rounds - Math.ceil(kicks / 2), rounds - Math.floor(kicks / 2)];
    const outcomes = new Set<number>();
    for (let x = 0; x <= left[0]; x++) for (let y = 0; y <= left[1]; y++) outcomes.add(Math.sign(a + x - b - y));
    return outcomes.size === 1 && !outcomes.has(0);
  };
  // play out every possible shoot-out. In sudden death a pair of kicks either decides it or changes nothing but the count,
  // on which the rule doesn't depend, so two extra rounds cover the rest.
  let seen = 0;
  const kick = (kicks: number, a: number, b: number) => {
    seen++;
    assert.equal(shootoutOver(kicks, a, b), settled(kicks, a, b), `${a}-${b} after ${kicks}`);
    if (shootoutOver(kicks, a, b)) { assert.notEqual(a, b); return; }
    if (kicks >= 10 && kicks % 2 === 0) assert.equal(a, b);
    if (kicks === 14) return;
    if (kicks % 2 === 0) { kick(kicks + 1, a + 1, b); kick(kicks + 1, a, b); } else { kick(kicks + 1, a, b + 1); kick(kicks + 1, a, b); }
  };
  kick(0, 0, 0);
  assert.ok(seen > 500);
});

test('league tables always add up', () => {
  // induction: a new table adds up, and each kind of result moves every total by amounts that keep it adding up
  const sums = (...rows: ReturnType<typeof emptyStanding>[]) => rows.every((s) => s.p === s.w + s.d + s.l && s.pts === 3 * s.w + s.d) && rows[0].gf + rows[1].gf === rows[0].ga + rows[1].ga && rows[0].w + rows[1].w === rows[0].l + rows[1].l;
  assert.ok(sums(emptyStanding(1), emptyStanding(2)));
  for (let hg = 0; hg <= 15; hg++) for (let ag = 0; ag <= 15; ag++) {
    const comp = { standings: [emptyStanding(1), emptyStanding(2)] } as any;
    applyLeagueResult(comp, { homeId: 1, awayId: 2, result: { hg, ag } } as any);
    assert.ok(sums(comp.standings[0], comp.standings[1]) && comp.standings[0].p === 1, `${hg}-${ag}`);
  }
});

test('the random numbers used for whole-number draws never leave their range', () => {
  // next() is a 32-bit integer over 2^32. At its largest, floor(next() * n) must still be below n; for the ranges the game uses (up to a million) check it at that extreme.
  const top = (2 ** 32 - 1) / 2 ** 32;
  assert.ok(top < 1);
  for (let n = 1; n <= 1_000_000; n++) if (Math.floor(top * n) !== n - 1) assert.fail(`${n}`);
});
