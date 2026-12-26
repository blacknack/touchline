import { GameState } from '../src/engine/types';
import { calendarFor } from '../src/engine/season';
import { managedClubId } from '../src/engine/squads';
import { ATTR_KEYS, positionRatings } from '../src/engine/attributes';

const PLAYER_RANGES = [['morale', 0, 100], ['condition', 0, 100], ['sharpness', 0, 100], ['unhappy', 0, 100], ['ovr', 1, 99], ['pot', 1, 99]] as const;

/** Everything that must hold between any two days of any career. Returns one line per violation. */
export function violations(state: GameState): string[] {
  const out: string[] = [];
  const bad = (rule: string, detail: string) => { out.push(`${rule}: ${detail}`); };
  const clubs = Object.values(state.clubs), players = Object.values(state.players);
  const mine = managedClubId(state);
  const playing = (clubId: number) => state.competitions[state.clubs[clubId].leagueId ?? '']?.type === 'league';

  // a manager has a club with a league to play in, or somewhere to go
  if (mine) {
    if (!playing(mine)) bad('jobs', `${state.clubs[mine].name} have no league`);
    if (state.jobOffers.length) bad('jobs', 'offers to a manager with a job');
  } else {
    if (!state.jobOffers.length) bad('jobs', 'out of work with nowhere to go');
    for (const o of state.jobOffers) if (!playing(o.clubId)) bad('jobs', `${state.clubs[o.clubId].name} offer a job with no season to manage`);
    if (state.offers.some((o) => (o.isUserBid || o.isUserSale) && (o.status === 'pending' || o.status === 'accepted'))) bad('jobs', 'a manager out of work has transfers open');
  }
  for (const c of clubs) if (!!c.managerName !== (c.id === mine)) bad('jobs', `${c.name} has manager '${c.managerName}'`);

  // every player is on exactly one club's books, or is a free agent
  const home = new Map<number, number>();
  for (const c of clubs) for (const id of c.players) {
    if (home.has(id)) bad('one-club', `${id} is at ${home.get(id)} and ${c.id}`);
    home.set(id, c.id);
    if (!state.players[id]) bad('no-ghosts', `${c.name} lists missing player ${id}`);
  }
  const free = new Set(state.freeAgents);
  if (free.size !== state.freeAgents.length) bad('one-club', 'a free agent is listed twice');
  for (const id of free) if (!state.players[id]) bad('no-ghosts', `free agent ${id} is missing`);
  for (const p of players) {
    if ((home.get(p.id) ?? null) !== p.clubId) bad('membership', `${p.name} says ${p.clubId}, squads say ${home.get(p.id)}`);
    if (free.has(p.id) !== (p.clubId === null)) bad('membership', `${p.name} club ${p.clubId} free ${free.has(p.id)}`);
    if (p.loanFrom !== null && (p.clubId === null || p.loanFrom === p.clubId || !state.clubs[p.loanFrom])) bad('loans', `${p.name} at ${p.clubId} on loan from ${p.loanFrom}`);
    for (const [k, lo, hi] of PLAYER_RANGES) if (!(p[k] >= lo && p[k] <= hi)) bad('ranges', `${p.name} ${k} ${p[k]}`);
    if (p.pot < p.ovr) bad('ranges', `${p.name} pot ${p.pot} below ovr ${p.ovr}`);
    if (p.id % 10 === state.day % 10) { // slow, so a tenth of them at a time
      const cached = positionRatings(p), fresh = positionRatings({ ...p, attrs: JSON.parse(JSON.stringify(p.attrs)) });
      if (cached.some((v, i) => v !== fresh[i])) bad('cache', `${p.name}'s ratings are stale`);
    }
    for (const k of ATTR_KEYS) { const v = p.attrs[k]; if (!(Number.isInteger(v) && v >= 1 && v <= 20)) bad('ranges', `${p.name} ${k} ${v}`); }
    if (!(p.wage >= 0 && p.value >= 0)) bad('ranges', `${p.name} wage ${p.wage} value ${p.value}`);
    if (p.injury && !(p.injury.daysLeft > 0 && p.injury.daysLeft <= p.injury.totalDays)) bad('injury', `${p.name} ${p.injury.daysLeft}/${p.injury.totalDays}`);
    if (p.clubId !== null && p.contractEnd < state.seasonYear + 1) bad('contract', `${p.name} plays on after ${p.contractEnd}`);
    for (const [cid, n] of Object.entries(p.suspension)) if (n < 0) bad('suspension', `${p.name} ${cid} ${n}`);
    let apps = 0, goals = 0;
    for (const [cid, s] of Object.entries(p.stats)) {
      if (s.saves < 0) bad('stats', `${p.name} has ${s.saves} saves in ${cid}`);
      if (s.starts > s.apps || s.minutes > s.apps * 120 || s.pensScored > s.goals) bad('stats', `${p.name} ${cid} ${JSON.stringify(s)}`);
      if (cid !== 'ALL') { apps += s.apps; goals += s.goals; }
    }
    if (p.stats.ALL && (p.stats.ALL.apps !== apps || p.stats.ALL.goals !== goals)) bad('stats', `${p.name} totals`);
  }

  for (const c of clubs) {
    for (const k of ['boardConfidence', 'fanHappiness', 'reputation'] as const) if (!(c[k] >= 0 && c[k] <= 100)) bad('ranges', `${c.name} ${k} ${c[k]}`);
    if (!Number.isFinite(c.balance) || !Number.isFinite(c.transferBudget)) bad('ranges', `${c.name} money`);
    const numbers = c.players.map((id) => state.players[id]?.number);
    if (numbers.some((n) => !(n! >= 1 && n! <= 99))) bad('numbers', `${c.name} has a player without a number`);
    if (new Set(numbers).size !== numbers.length) bad('numbers', `${c.name} has a duplicate number`);
    for (const id of [...c.lineup.starters, ...c.lineup.bench]) if (id !== null && !c.players.includes(id)) bad('lineup', `${c.name} picks ${id}, who is not theirs`);
    if (c.id === mine) continue; // the user may run his squad into the ground
    if (!c.players.some((id) => state.players[id].pos === 'GK')) bad('squad', `${c.name} has no goalkeeper`);
    if (c.players.length < 14) bad('squad', `${c.name} has ${c.players.length} players`);
  }

  // fixtures
  const busy = new Set<string>();
  const cal = calendarFor(state);
  for (const f of Object.values(state.fixtures)) {
    if (f.played !== (f.result !== null)) bad('fixtures', `${f.id} played ${f.played} without matching result`);
    if (!f.played && f.day < state.day) bad('fixtures', `${f.compId} ${f.stageName} ${state.clubs[f.homeId].name}-${state.clubs[f.awayId].name} on ${f.day} never played`);
    if (f.day < cal.seasonStart || f.day > cal.seasonEnd) bad('fixtures', `${f.id} outside the season`);
    if (f.homeId === f.awayId) bad('fixtures', `${f.id} against itself`);
    for (const id of [f.homeId, f.awayId]) { const k = `${id}@${f.day}`; if (busy.has(k)) bad('two-games-a-day', `${state.clubs[id].name} on ${f.day} (${f.compId})`); busy.add(k); }
    if (f.result) {
      const r = f.result;
      if (r.scorers.H.length !== r.hg || r.scorers.A.length !== r.ag) bad('results', `${f.id} goals and scorers differ`);
      if (f.knockout && r.winnerId !== f.homeId && r.winnerId !== f.awayId) bad('results', `${f.id} knockout without a winner`);
      if (r.pens && r.pens[0] === r.pens[1]) bad('results', `${f.id} level shoot-out`);
      for (const s of [r.stats.H, r.stats.A]) if (s.onTarget > s.shots || s.onTarget + s.blocked > s.shots) bad('results', `${f.id} on target ${s.onTarget} blocked ${s.blocked} of ${s.shots}`);
      if (r.hg > r.stats.H.onTarget || r.ag > r.stats.A.onTarget) bad('results', `${f.id} more goals than shots on target`);
      for (const side of ['H', 'A'] as const) if (r.events.filter((e) => e.type === 'sub' && e.side === side).length > 5) bad('results', `${f.id} more than five subs`);
    }
  }

  // competitions
  for (const comp of Object.values(state.competitions)) {
    if (new Set(comp.teams).size !== comp.teams.length) bad('entrants', `${comp.id} has a club twice`);
    if (comp.standings) {
      let gf = 0, ga = 0, w = 0, l = 0;
      for (const s of comp.standings) { gf += s.gf; ga += s.ga; w += s.w; l += s.l; if (s.p !== s.w + s.d + s.l || s.pts !== 3 * s.w + s.d) bad('table', `${comp.id} ${s.clubId}`); }
      if (gf !== ga || w !== l) bad('table', `${comp.id} goals ${gf}/${ga} wins ${w}/${l}`);
    }
    comp.stages?.forEach((st, i) => {
      if (st.byes?.length) bad('cup-size', `${comp.id} ${st.name} needed a bye`);
      const ties = st.fixtureIds.length / (st.twoLegged ? 2 : 1), left = comp.stages!.length - 1 - i;
      if (st.drawn && comp.type !== 'euro' && left <= 3 && ties !== 2 ** left) bad('cup-size', `${comp.id} ${st.name} has ${ties} ties`);
    });
  }
  // unique ids
  if (new Set(state.offers.map((o) => o.id)).size !== state.offers.length) bad('ids', 'duplicate offer id');
  if (new Set(state.news.map((n) => n.id)).size !== state.news.length) bad('ids', 'duplicate news id');
  return out;
}

/** Holds on the last day of a season, before rollover */
export function unfinished(state: GameState): string[] {
  return Object.values(state.competitions).filter((c) => !c.finished || !c.winnerId).map((c) => `${c.id} was never decided`);
}
