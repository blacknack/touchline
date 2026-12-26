import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { buildWorld } from '../src/engine/world';
import { MatchOptions, MatchSim, KEY_EVENTS, Side } from '../src/engine/match/engine';
import { FORMATION_NAMES, pickLineup } from '../src/engine/tactics';
import { Fixture, MatchEvent, Tactic } from '../src/engine/types';

const { clubs, players } = buildWorld(1, 0);
const all = Object.values(clubs);

const tactic: fc.Arbitrary<Tactic> = fc.record({
  formation: fc.constantFrom(...FORMATION_NAMES), mentality: fc.constantFrom('very-defensive', 'defensive', 'balanced', 'attacking', 'very-attacking'), tempo: fc.constantFrom('slow', 'normal', 'fast'),
  width: fc.constantFrom('narrow', 'normal', 'wide'), pressing: fc.constantFrom('low', 'medium', 'high'), line: fc.constantFrom('deep', 'normal', 'high'), passing: fc.constantFrom('short', 'mixed', 'direct'), counter: fc.boolean(), timeWasting: fc.boolean(),
} as const);
const game = fc.record({
  seed: fc.integer({ min: 0, max: 2 ** 32 - 1 }), home: fc.nat(all.length - 1), gap: fc.integer({ min: 1, max: all.length - 1 }), homeTactic: tactic, awayTactic: tactic,
  tie: fc.oneof(fc.constant({ knockout: false }), fc.constant({ knockout: true }), fc.record({ knockout: fc.constant(true), aggregate: fc.tuple(fc.nat(4), fc.nat(4)) })) as fc.Arbitrary<{ knockout: boolean; aggregate?: [number, number] }>,
  neutral: fc.boolean(),
});
type Game = typeof game extends fc.Arbitrary<infer T> ? T : never;

function kickOff(g: Game, extra: Partial<MatchOptions> = {}) {
  const home = { ...all[g.home], tactic: g.homeTactic }, away = { ...all[(g.home + g.gap) % all.length], tactic: g.awayTactic };
  return new MatchSim(players, home, away, { id: 1 } as Fixture, {
    seed: g.seed, homeLineup: pickLineup(home, players, 'ALL'), awayLineup: pickLineup(away, players, 'ALL'), homeTactic: g.homeTactic, awayTactic: g.awayTactic, neutral: g.neutral, userSide: null, ...g.tie, ...extra,
  });
}
const count = (events: MatchEvent[], side: Side, ...types: string[]) => events.filter((e) => e.side === side && types.includes(e.type)).length;

/** What must be true of any finished match */
function check(sim: MatchSim, g: Game) {
  const r = sim.result(), agg = g.tie.aggregate ?? [0, 0];
  for (const [side, opp, goals] of [['H', 'A', r.hg], ['A', 'H', r.ag]] as [Side, Side, number][]) {
    const s = r.stats[side], ev = r.events, squad = [...r.lineups[side], ...r.benches[side]];
    assert.equal(goals, count(ev, side, 'goal', 'pen_goal'));
    assert.equal(goals, r.scorers[side].length);
    assert.equal(s.onTarget, goals + r.stats[opp].saves + count(ev, side, 'post', 'var_overturn'), 'every shot on target is a goal, a save, off the woodwork or ruled out');
    assert.ok(s.onTarget + s.blocked <= s.shots && s.xg >= 0);
    assert.equal(s.reds, count(ev, side, 'red', 'second_yellow'));
    assert.equal(s.yellows, count(ev, side, 'yellow', 'second_yellow'));
    // substitutions: five players in three stoppages, not counting the breaks
    const subs = ev.filter((e) => e.type === 'sub' && e.side === side);
    const breaks = ['45+0', '90+0', '105+0'];
    assert.ok(subs.length <= 5, `${subs.length} substitutes`);
    assert.equal(new Set(subs.map((e) => e.playerId)).size, subs.length);
    if (!r.et) assert.ok(new Set(subs.map((e) => `${e.minute}+${e.added}`).filter((k) => k !== breaks[0])).size <= 3, 'more than three stoppages');
    // nobody does anything after going off
    const gone = new Set<number>();
    for (const e of ev) {
      if (e.side !== side) continue;
      if (e.type !== 'sub' && e.playerId !== undefined) assert.ok(squad.includes(e.playerId) && !gone.has(e.playerId), `${e.type} by ${e.playerId} after going off`);
      if (e.type === 'red' || e.type === 'second_yellow') gone.add(e.playerId!);
      if (e.type === 'sub') gone.add(e.secondaryId!);
    }
    const on = sim.team(side).onPitch;
    assert.ok(on.length <= 11 && new Set(on.map((o) => o.id)).size === on.length && on.every((o) => !gone.has(o.id)));
    for (const o of sim.team(side).squad) assert.ok(o.fatigue >= 0 && o.fatigue <= 1);
  }
  assert.equal(r.stats.H.possession + r.stats.A.possession, 100);
  for (const [id, v] of Object.entries(r.ratings)) assert.ok(v >= 3 && v <= 10 && r.minutes[+id] >= 1 && r.minutes[+id] <= 120);
  assert.ok(r.attendance <= sim.H.club.capacity);
  // the clock and the score only go forwards
  r.events.forEach((e, i) => { const p = r.events[i - 1]; if (p) assert.ok((e.minute > p.minute || (e.minute === p.minute)) && e.score![0] >= p.score![0] && e.score![1] >= p.score![1]); });
  // the right side wins, by the right route
  const diff = r.hg + agg[0] - r.ag - agg[1];
  if (!g.tie.knockout) { assert.ok(!r.et && !r.pens); assert.equal(r.winnerId, r.hg === r.ag ? null : r.hg > r.ag ? r.homeId : r.awayId); }
  else {
    assert.equal(r.et, r.ftHg + agg[0] === r.ftAg + agg[1]);
    assert.equal(r.pens !== undefined, diff === 0);
    const by = diff || r.pens![0] - r.pens![1];
    assert.notEqual(by, 0);
    assert.equal(r.winnerId, by > 0 ? r.homeId : r.awayId);
  }
}

test('any match, any tactics, any kind of tie: the result is consistent', async () => {
  await fc.assert(fc.property(game, (g) => { const sim = kickOff(g); sim.runAll(); check(sim, g); }), { numRuns: 3000 });
});

test('the same holds with a manager interfering at random', async () => {
  const orders = fc.array(fc.record({ minute: fc.nat(125), out: fc.nat(10), sub: fc.nat(8), tactic: fc.option(tactic) }), { maxLength: 25 });
  await fc.assert(fc.property(game, orders, fc.constantFrom<Side>('H', 'A'), fc.boolean(), (g, list, side, autoSubs) => {
    const sim = kickOff(g, { userSide: side, autoSubs });
    for (let i = 0; !sim.finished; i++) {
      for (const o of list) if (o.minute === i) {
        const t = sim.team(side), out = t.onPitch[o.out], used = t.subsUsed;
        if (o.tactic) sim.setTactic(side, o.tactic);
        else if (out && t.bench[o.sub]) assert.equal(sim.substitute(side, out.id, t.bench[o.sub]), t.subsUsed === used + 1);
      }
      sim.step();
    }
    check(sim, g);
  }), { numRuns: 1500 });
});

test('leaving out commentary nobody will read changes nothing else', async () => {
  await fc.assert(fc.property(game, (g) => {
    const full = kickOff(g).runAll(), quick = kickOff(g, { keyEventsOnly: true }).runAll();
    const key = (r: typeof full) => ({ ...r, events: r.events.filter((e) => KEY_EVENTS.has(e.type)) });
    assert.deepEqual(key(quick), key(full));
  }), { numRuns: 500 });
});

test('a shoot-out commentary line shows the shoot-out score, not the match score', () => {
  let kicks = 0;
  for (let seed = 0; kicks < 50; seed++) {
    const sim = kickOff({ seed, home: seed % all.length, gap: 1, homeTactic: all[0].tactic, awayTactic: all[0].tactic, tie: { knockout: true }, neutral: true });
    const pens = [0, 0];
    for (const e of sim.runAll().events) if (e.type === 'shootout_goal') { pens[e.side === 'H' ? 0 : 1]++; kicks++; assert.match(e.text, new RegExp(`${pens[0]}-${pens[1]}`)); }
  }
});
