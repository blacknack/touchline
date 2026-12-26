import { createHash } from 'node:crypto';
import * as fc from 'fast-check';
import { createGame } from '../src/engine/game';
import { MatchSim } from '../src/engine/match/engine';
import { StopReason, advanceDay, applyResult, buildMatchOptions, finishDay } from '../src/engine/sim';
import { FORMATION_NAMES, repairLineup } from '../src/engine/tactics';
import { takeJob } from '../src/engine/jobs';
import { askingPrice, makeOffer, offerContract, releasePlayer, settleOffer, wageDemand } from '../src/engine/transfers';
import { GameState } from '../src/engine/types';

export const digest = (x: unknown) => createHash('sha1').update(JSON.stringify(x)).digest('hex');
export const newGame = (seed: number, clubName: string): GameState => {
  const probe = createGame(seed, 1, 'Test');
  const { id } = Object.values(probe.clubs).find((c) => c.name === clubName)!;
  return createGame(seed, id, 'Test');
};

/** One day of a career, playing the user's match with his own line-up and tactic if there is one */
export function playDay(state: GameState): StopReason {
  const { random } = Math;
  Math.random = () => { throw new Error('the engine must only use its own seeded generator'); };
  try { return day(state); } finally { Math.random = random; }
}
function day(state: GameState): StopReason {
  const stop = advanceDay(state);
  if (stop !== 'match') return stop;
  const f = state.fixtures[state.pendingUserFixture!], club = state.clubs[state.manager.clubId];
  club.lineup = repairLineup(club, state.players, f.compId);
  const opts = buildMatchOptions(state, f, f.homeId === club.id ? 'H' : 'A', club.lineup, club.tactic);
  const sim = new MatchSim(state.players, state.clubs[f.homeId], state.clubs[f.awayId], f, { ...opts, autoSubs: true });
  applyResult(state, f, sim.runAll());
  return finishDay(state);
}

/** Something a manager might do between matches */
export const action = fc.record({ kind: fc.constantFrom('bid', 'bid', 'loan', 'settle', 'settle', 'settle', 'renew', 'renew', 'release', 'list', 'train', 'tactic', 'lineup', 'crisis', 'deduct'), n: fc.nat(1e6), m: fc.nat(1e6), x: fc.double({ min: 0.5, max: 2, noNaN: true }) });
export type Action = typeof action extends fc.Arbitrary<infer T> ? T : never;

export function act(state: GameState, { kind, n, m, x }: Action) {
  const at = <T>(list: T[], i: number): T => list[i % list.length];
  if (state.manager.unemployed) { if (n % 3) takeJob(state, at(state.jobOffers, n).clubId); return; }
  const club = state.clubs[state.manager.clubId];
  const own = state.players[at(club.players, n)];
  switch (kind) {
    case 'bid': case 'loan': {
      const pool = Object.values(state.players).filter((p) => p.clubId !== club.id && p.ovr > 60), p = state.players[at(n % 4 ? pool.map((q) => q.id) : [...state.freeAgents, pool[0].id], m)];
      makeOffer(state, p.id, club.id, p.clubId === null || kind === 'loan' ? 0 : Math.round(askingPrice(state, p) * x), Math.round(wageDemand(state, p, club) * x), 1 + (n % 5), kind === 'loan' && p.clubId !== null); break;
    }
    // any offer at all, not just the live ones: the screen may be showing a stale one
    case 'settle': if (state.offers.length) settleOffer(state, state.offers[state.offers.length - 1 - (n % Math.min(8, state.offers.length))].id); break;
    case 'renew': offerContract(state, own.id, Math.round(own.wage * x) + 500, 1 + (m % 5)); break;
    case 'release': if (club.players.length > 20) releasePlayer(state, own.id); break;
    case 'crisis': club.boardConfidence = 0; break; // results so bad the board may act
    case 'deduct': { const row = state.competitions[club.leagueId!]?.standings?.find((s) => s.clubId === club.id); if (row) row.deduction = 100; break; } // and points so few the club goes down
    case 'list': own.transferListed = !own.transferListed; break;
    case 'train': club.training = at(['balanced', 'attacking', 'defending', 'physical', 'technical', 'tactical', 'setpieces', 'rest'] as const as any, n); break;
    case 'tactic': club.tactic = { ...club.tactic, formation: at(FORMATION_NAMES, n), mentality: at(['defensive', 'balanced', 'attacking'] as const as any, m) }; break;
    case 'lineup': club.lineup = { ...club.lineup, starters: club.lineup.starters.map((_, i) => ((n >> i) & 1 ? null : at(club.players, m + i))) }; break;
  }
}
