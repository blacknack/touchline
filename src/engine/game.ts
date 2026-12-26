import { GameState } from './types';
import { buildWorld, SEASON_START_DAY } from './world';
import { startSeason, addNews, calendarFor, createSecondTier } from './season';
import { RNG, hashString } from './rng';
import { updateJobOffers } from './jobs';
import { pickLineup } from './tactics';
import { joinClub, fillSquad } from './squads';
import { NATIONS } from './data/nations';

const SAVE_VERSION = 3;

export function createGame(seed: number, clubId: number, managerName: string): GameState {
  const day = SEASON_START_DAY;
  const world = buildWorld(seed, day);
  const state: GameState = {
    version: SAVE_VERSION, seed, day, seasonYear: 2026,
    manager: { name: managerName, clubId, reputation: 40, history: [], seasonsInCharge: 0, unemployed: false },
    players: world.players, clubs: world.clubs, competitions: {}, fixtures: {}, news: [], offers: [], transfers: [], honours: [], awards: [],
    nextId: { player: world.nextPlayerId, fixture: 1, news: 1, offer: 1 },
    transferWindowOpen: true, shortlist: [], lastMatchResult: null, pendingUserFixture: null,
    stats: { seasonsPlayed: 0, matchesPlayed: 0 }, euroCoefficients: {}, lastSeasonTables: {}, lastCupResults: {}, freeAgents: [], jobOffers: [],
    options: { autoSubs: true, matchSpeed: 3 },
  };
  for (const n of Object.values(NATIONS)) if (n.uefa) state.euroCoefficients[n.code] = n.coefficient;
  const club = state.clubs[clubId];
  club.managerName = managerName;
  state.manager.reputation = Math.round(club.reputation * 0.6);
  startSeason(state);
  club.lineup = pickLineup(club, state.players, club.leagueId ?? 'ALL');
  addNews(state, { category: 'board', title: `Welcome to ${club.name}`, body: `The board has appointed you as the new head coach of ${club.name}. Expectation for this season: ${club.expectation}. Transfer budget: €${(club.transferBudget / 1e6).toFixed(1)}M, wage budget €${club.wageBudget.toLocaleString()}/week.`, important: true, clubId });
  return state;
}

export function playableClubs(state: GameState) {
  return Object.values(state.clubs).filter((c) => c.tier === 1 && ['ENG1', 'ESP1', 'GER1', 'ITA1', 'FRA1'].includes(c.leagueId ?? ''));
}

/** Bring a save from an older version up to date */
export function migrate(state: GameState): GameState {
  if (state.version < 2) {
    // offer ids could repeat, shirt numbers could clash or be missing, and potential could fall behind ability
    state.offers.forEach((o, i) => { o.id = i + 1; });
    state.nextId.offer = state.offers.length + 1;
    for (const club of Object.values(state.clubs)) {
      const ids = club.players;
      club.players = [];
      for (const id of ids) joinClub(state, state.players[id], club);
    }
    for (const p of Object.values(state.players)) p.pot = Math.max(p.pot, p.ovr);
    state.version = 2;
  }
  if (state.version < 3) {
    // sacked managers had no offers and relegated ones no league
    state.jobOffers = [];
    const rng = new RNG(hashString(`${state.seed}-migrate-${state.day}`));
    if (state.manager.unemployed) {
      const club = state.clubs[state.manager.clubId];
      club.managerName = '';
      fillSquad(state, club, rng);
      updateJobOffers(state);
    } else if (state.day < calendarFor(state).leagueStart.ENG1) createSecondTier(state, rng); // too late in the season otherwise; next one
    state.version = SAVE_VERSION;
  }
  return state;
}
