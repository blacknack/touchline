import { Club, GameState, Player, Pos, ALL_POS } from './types';
import { RNG } from './rng';
import { generatePlayer } from './world';

/** Squad members wanted per position */
export const POS_NEED: Record<Pos, number> = { GK: 2, CB: 4, LB: 2, RB: 2, DM: 2, CM: 3, AM: 2, LW: 2, RW: 2, ST: 3 };

/** The club the user is in charge of. Between jobs it is 0, which no club is (`manager.clubId` stays on the last one). */
export const managedClubId = (state: GameState) => (state.manager.unemployed ? 0 : state.manager.clubId);

// Every change of club goes through these, which keep squads, free agents, line-ups and shirt numbers consistent.

/** Take a player out of his club or off the free-agent list. Give him somewhere to go straight after. */
export function leaveClub(state: GameState, p: Player) {
  if (p.clubId === null) { state.freeAgents = state.freeAgents.filter((id) => id !== p.id); return; }
  const club = state.clubs[p.clubId], l = club.lineup;
  const without = (id: number | null) => (id === p.id ? null : id);
  club.players = club.players.filter((id) => id !== p.id);
  club.lineup = {
    starters: l.starters.map(without), bench: l.bench.map(without),
    captain: without(l.captain), penaltyTaker: without(l.penaltyTaker), freeKickTaker: without(l.freeKickTaker), cornerTaker: without(l.cornerTaker),
  };
}

/** Add a player to a club, keeping his number if nobody there wears it */
export function joinClub(state: GameState, p: Player, club: Club) {
  const taken = new Set(club.players.map((id) => state.players[id].number));
  if (!p.number || taken.has(p.number)) { p.number = 2; while (taken.has(p.number)) p.number++; }
  state.players[p.id] = p;
  p.clubId = club.id;
  club.players.push(p.id);
}

export function makeFreeAgent(state: GameState, p: Player) {
  leaveClub(state, p);
  p.clubId = null; p.loanFrom = null; p.transferListed = false;
  state.freeAgents.push(p.id);
}

/** Whether a club can let a player go and still field a side */
export function canSpare(state: GameState, p: Player): boolean {
  const squad = state.clubs[p.clubId!].players;
  return squad.length > 16 && (p.pos !== 'GK' || squad.some((id) => id !== p.id && state.players[id].pos === 'GK'));
}

/** Top a club up from the academy to 18 players including two goalkeepers */
export function fillSquad(state: GameState, club: Club, rng: RNG) {
  const short = { ...POS_NEED };
  for (const id of club.players) short[state.players[id].pos]--;
  while (short.GK > 0 || club.players.length < 18) {
    const pos = short.GK > 0 ? 'GK' : ALL_POS.reduce((a, b) => (short[b] > short[a] ? b : a));
    short[pos]--;
    joinClub(state, generatePlayer(state, rng, club.id, club.nation, club.reputation, pos, Math.round(31 + club.reputation * 0.5 + rng.normal(0, 3)), state.day, [17, 22]), club);
  }
}

/** Every AI club */
export function fillSquads(state: GameState, rng: RNG) {
  for (const club of Object.values(state.clubs)) if (club.id !== managedClubId(state)) fillSquad(state, club, rng);
}
