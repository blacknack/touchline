// Whole careers with a manager doing random things. RUNS=20 npm test goes deeper.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { calendarFor } from '../src/engine/season';
import { unfinished, violations } from './invariants';
import { Action, act, action, digest, newGame, playDay } from './play';

const RUNS = Number(process.env.RUNS ?? 2);
const plan = fc.record({ seed: fc.integer({ min: 1, max: 1e9 }), club: fc.constantFrom('Arsenal', 'FC Barcelona', 'Como', 'Bayern München', 'Real Madrid', 'Getafe'), actions: fc.array(action, { minLength: 60, maxLength: 60 }) });

test('every invariant holds throughout a career, and every competition is decided', async () => {
  await fc.assert(fc.property(plan, ({ seed, club, actions }) => {
    const state = newGame(seed, club);
    const check = (when: string) => { const v = violations(state); assert.deepEqual(v.slice(0, 5), [], `${when}: ${v.length} violations`); };
    for (let seasons = 0, day = 0; seasons < 2; day++) {
      if (day % 6 === 0) act(state, actions[(day / 6) % actions.length]);
      if (state.day === calendarFor(state).seasonEnd) assert.deepEqual(unfinished(state), []);
      const stop = playDay(state);
      if (stop === 'season') seasons++;
      if (stop === 'season' || day % 20 === 0) check(`${state.seasonYear} day ${state.day}`);
      const cal = calendarFor(state);
      assert.equal(state.transferWindowOpen, cal.transferWindows.some(([a, b]) => state.day >= a && state.day <= b), `window on day ${state.day}`);
    }
  }), { numRuns: RUNS, endOnFailure: true });
});

test('a career depends only on its seed and what the manager does: not on reloading, nor on other games in between', async () => {
  const step = (state: ReturnType<typeof newGame>, from: number, to: number, actions: Action[]) => {
    for (let day = from; day < to; day++) { if (day % 6 === 0) act(state, actions[(day / 6) % actions.length]); playDay(state); }
  };
  await fc.assert(fc.property(plan, fc.integer({ min: 1, max: 119 }), ({ seed, club, actions }, day) => {
    const straight = newGame(seed, club);
    step(straight, 0, 120, actions);
    let reloaded = newGame(seed, club);
    const other = newGame(seed + 1, club);
    step(reloaded, 0, day, actions);
    step(other, 0, day, actions);
    reloaded = day % 2 ? structuredClone(reloaded) : JSON.parse(JSON.stringify(reloaded)); // autosave and export
    step(other, day, day + 1, actions);
    step(reloaded, day, 120, actions);
    assert.equal(digest(reloaded), digest(straight));
  }), { numRuns: RUNS, endOnFailure: true });
});
