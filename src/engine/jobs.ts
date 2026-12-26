import { Club, GameState } from './types';
import { RNG, hashString, clamp } from './rng';
import { seasonLabel } from './attributes';
import { pickLineup } from './tactics';
import { fillSquad, managedClubId } from './squads';
import { addNews } from './season';

const OFFERS = 3, OFFER_DAYS = 28;

/** Put the season, or the part of it spent at this club, on the manager's record. Returns what was won. */
export function recordSpell(state: GameState, club: Club, leaguePos: number | null, sacked = false): string[] {
  const since = state.manager.since ?? 0;
  const honours = Object.values(state.competitions).filter((c) => c.winnerId === club.id && c.seasonFixtures.some((id) => state.fixtures[id].day >= since)).map((c) => c.name);
  state.manager.history.push({ season: seasonLabel(state.seasonYear), clubId: club.id, clubName: club.name, leaguePos, honours, ...(sacked && { sacked }) });
  return honours;
}

export function sack(state: GameState, leaguePos: number | null) {
  const club = state.clubs[state.manager.clubId];
  recordSpell(state, club, leaguePos, true);
  // bids and sales in progress were the manager's, not the club's
  for (const o of state.offers) if ((o.isUserBid || o.isUserSale) && (o.status === 'pending' || o.status === 'accepted')) o.status = 'withdrawn';
  state.manager.unemployed = true;
  state.manager.reputation = clamp(state.manager.reputation - 8, 1, 100);
  club.managerName = '';
  fillSquad(state, club, new RNG(hashString(`${state.seed}-sacked-${state.day}`)));
  addNews(state, { category: 'board', title: 'You have been sacked', body: `The board of ${club.name} has relieved you of your duties following a run of poor results.`, important: true, clubId: club.id });
  state.jobOffers = [];
  updateJobOffers(state);
}

/** While out of work, keep a few offers open from clubs about the manager's level. There is always somewhere to go. */
export function updateJobOffers(state: GameState) {
  if (managedClubId(state)) return;
  // only clubs whose league is being played, so that there is a season to manage
  const hiring = Object.values(state.clubs).filter((c) => state.competitions[c.leagueId ?? '']?.type === 'league' && c.id !== state.manager.clubId);
  const open = new Set(hiring.map((c) => c.id));
  state.jobOffers = state.jobOffers.filter((o) => open.has(o.clubId) && state.day - o.day < OFFER_DAYS);
  if (state.jobOffers.length >= OFFERS) return;
  const rng = new RNG(hashString(`${state.seed}-jobs-${state.day}`));
  const offered = new Set(state.jobOffers.map((o) => o.clubId)), level = state.manager.reputation + 15;
  // clubs above the manager's level are three times as hard to land as clubs below it
  const best = hiring.filter((c) => !offered.has(c.id))
    .map((c) => ({ c, distance: (c.reputation > level ? 3 * (c.reputation - level) : level - c.reputation) + rng.float(0, 12) }))
    .sort((a, b) => a.distance - b.distance).slice(0, OFFERS - offered.size);
  for (const { c } of best) state.jobOffers.push({ clubId: c.id, day: state.day });
  if (best.length) addNews(state, { category: 'board', title: 'Job offers', body: `${best.map(({ c }) => c.name).join(', ')} would like you as their new head coach.`, important: true });
}

/** Accept one of the offers. Returns false if it is not on the table. */
export function takeJob(state: GameState, clubId: number): boolean {
  if (managedClubId(state) || !state.jobOffers.some((o) => o.clubId === clubId)) return false;
  const club = state.clubs[clubId];
  state.manager.clubId = clubId;
  state.manager.unemployed = false;
  state.manager.since = state.day;
  club.managerName = state.manager.name;
  club.boardConfidence = 60;
  club.lineup = pickLineup(club, state.players, club.leagueId ?? 'ALL');
  state.jobOffers = [];
  state.lastMatchResult = null;
  addNews(state, { category: 'board', title: `Welcome to ${club.name}`, body: `You are the new head coach of ${club.name}. Expectation: ${club.expectation}.`, important: true, clubId });
  return true;
}
