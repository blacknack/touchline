import { ALL_POS, Club, Lineup, Player, Pos, Tactic } from './types';
import { POS_INDEX, ovrAtPosition, positionRatings } from './attributes';

export interface FormationSlot {
  pos: Pos;
  x: number; // 0..100 (left-right)
  y: number; // 0..100 (own goal 0 -> opponent goal 100)
  role: string;
}

export const FORMATIONS: Record<string, FormationSlot[]> = {
  '4-3-3': [
    { pos: 'GK', x: 50, y: 5, role: 'GK' },
    { pos: 'RB', x: 85, y: 25, role: 'FB' }, { pos: 'CB', x: 62, y: 20, role: 'CD' }, { pos: 'CB', x: 38, y: 20, role: 'CD' }, { pos: 'LB', x: 15, y: 25, role: 'FB' },
    { pos: 'DM', x: 50, y: 42, role: 'DM' }, { pos: 'CM', x: 68, y: 55, role: 'CM' }, { pos: 'CM', x: 32, y: 55, role: 'CM' },
    { pos: 'RW', x: 82, y: 78, role: 'W' }, { pos: 'ST', x: 50, y: 88, role: 'ST' }, { pos: 'LW', x: 18, y: 78, role: 'W' },
  ],
  '4-2-3-1': [
    { pos: 'GK', x: 50, y: 5, role: 'GK' },
    { pos: 'RB', x: 85, y: 25, role: 'FB' }, { pos: 'CB', x: 62, y: 20, role: 'CD' }, { pos: 'CB', x: 38, y: 20, role: 'CD' }, { pos: 'LB', x: 15, y: 25, role: 'FB' },
    { pos: 'DM', x: 62, y: 45, role: 'DM' }, { pos: 'DM', x: 38, y: 45, role: 'DM' },
    { pos: 'RW', x: 82, y: 70, role: 'W' }, { pos: 'AM', x: 50, y: 68, role: 'AM' }, { pos: 'LW', x: 18, y: 70, role: 'W' },
    { pos: 'ST', x: 50, y: 88, role: 'ST' },
  ],
  '4-4-2': [
    { pos: 'GK', x: 50, y: 5, role: 'GK' },
    { pos: 'RB', x: 85, y: 25, role: 'FB' }, { pos: 'CB', x: 62, y: 20, role: 'CD' }, { pos: 'CB', x: 38, y: 20, role: 'CD' }, { pos: 'LB', x: 15, y: 25, role: 'FB' },
    { pos: 'RW', x: 85, y: 55, role: 'WM' }, { pos: 'CM', x: 62, y: 50, role: 'CM' }, { pos: 'CM', x: 38, y: 50, role: 'CM' }, { pos: 'LW', x: 15, y: 55, role: 'WM' },
    { pos: 'ST', x: 60, y: 86, role: 'ST' }, { pos: 'ST', x: 40, y: 86, role: 'ST' },
  ],
  '4-4-1-1': [
    { pos: 'GK', x: 50, y: 5, role: 'GK' },
    { pos: 'RB', x: 85, y: 25, role: 'FB' }, { pos: 'CB', x: 62, y: 20, role: 'CD' }, { pos: 'CB', x: 38, y: 20, role: 'CD' }, { pos: 'LB', x: 15, y: 25, role: 'FB' },
    { pos: 'RW', x: 85, y: 55, role: 'WM' }, { pos: 'CM', x: 62, y: 50, role: 'CM' }, { pos: 'CM', x: 38, y: 50, role: 'CM' }, { pos: 'LW', x: 15, y: 55, role: 'WM' },
    { pos: 'AM', x: 50, y: 70, role: 'AM' }, { pos: 'ST', x: 50, y: 88, role: 'ST' },
  ],
  '4-1-4-1': [
    { pos: 'GK', x: 50, y: 5, role: 'GK' },
    { pos: 'RB', x: 85, y: 25, role: 'FB' }, { pos: 'CB', x: 62, y: 20, role: 'CD' }, { pos: 'CB', x: 38, y: 20, role: 'CD' }, { pos: 'LB', x: 15, y: 25, role: 'FB' },
    { pos: 'DM', x: 50, y: 40, role: 'DM' },
    { pos: 'RW', x: 85, y: 62, role: 'WM' }, { pos: 'CM', x: 62, y: 58, role: 'CM' }, { pos: 'CM', x: 38, y: 58, role: 'CM' }, { pos: 'LW', x: 15, y: 62, role: 'WM' },
    { pos: 'ST', x: 50, y: 88, role: 'ST' },
  ],
  '3-5-2': [
    { pos: 'GK', x: 50, y: 5, role: 'GK' },
    { pos: 'CB', x: 72, y: 20, role: 'CD' }, { pos: 'CB', x: 50, y: 17, role: 'CD' }, { pos: 'CB', x: 28, y: 20, role: 'CD' },
    { pos: 'RB', x: 90, y: 50, role: 'WB' }, { pos: 'CM', x: 64, y: 50, role: 'CM' }, { pos: 'DM', x: 50, y: 42, role: 'DM' }, { pos: 'CM', x: 36, y: 50, role: 'CM' }, { pos: 'LB', x: 10, y: 50, role: 'WB' },
    { pos: 'ST', x: 60, y: 86, role: 'ST' }, { pos: 'ST', x: 40, y: 86, role: 'ST' },
  ],
  '3-4-3': [
    { pos: 'GK', x: 50, y: 5, role: 'GK' },
    { pos: 'CB', x: 72, y: 20, role: 'CD' }, { pos: 'CB', x: 50, y: 17, role: 'CD' }, { pos: 'CB', x: 28, y: 20, role: 'CD' },
    { pos: 'RB', x: 90, y: 50, role: 'WB' }, { pos: 'CM', x: 62, y: 48, role: 'CM' }, { pos: 'CM', x: 38, y: 48, role: 'CM' }, { pos: 'LB', x: 10, y: 50, role: 'WB' },
    { pos: 'RW', x: 78, y: 78, role: 'W' }, { pos: 'ST', x: 50, y: 88, role: 'ST' }, { pos: 'LW', x: 22, y: 78, role: 'W' },
  ],
  '3-4-2-1': [
    { pos: 'GK', x: 50, y: 5, role: 'GK' },
    { pos: 'CB', x: 72, y: 20, role: 'CD' }, { pos: 'CB', x: 50, y: 17, role: 'CD' }, { pos: 'CB', x: 28, y: 20, role: 'CD' },
    { pos: 'RB', x: 90, y: 50, role: 'WB' }, { pos: 'CM', x: 62, y: 46, role: 'CM' }, { pos: 'CM', x: 38, y: 46, role: 'CM' }, { pos: 'LB', x: 10, y: 50, role: 'WB' },
    { pos: 'AM', x: 64, y: 70, role: 'AM' }, { pos: 'AM', x: 36, y: 70, role: 'AM' }, { pos: 'ST', x: 50, y: 88, role: 'ST' },
  ],
  '4-3-1-2': [
    { pos: 'GK', x: 50, y: 5, role: 'GK' },
    { pos: 'RB', x: 85, y: 25, role: 'FB' }, { pos: 'CB', x: 62, y: 20, role: 'CD' }, { pos: 'CB', x: 38, y: 20, role: 'CD' }, { pos: 'LB', x: 15, y: 25, role: 'FB' },
    { pos: 'DM', x: 50, y: 42, role: 'DM' }, { pos: 'CM', x: 68, y: 52, role: 'CM' }, { pos: 'CM', x: 32, y: 52, role: 'CM' },
    { pos: 'AM', x: 50, y: 68, role: 'AM' }, { pos: 'ST', x: 62, y: 86, role: 'ST' }, { pos: 'ST', x: 38, y: 86, role: 'ST' },
  ],
  '5-3-2': [
    { pos: 'GK', x: 50, y: 5, role: 'GK' },
    { pos: 'RB', x: 90, y: 32, role: 'WB' }, { pos: 'CB', x: 70, y: 20, role: 'CD' }, { pos: 'CB', x: 50, y: 17, role: 'CD' }, { pos: 'CB', x: 30, y: 20, role: 'CD' }, { pos: 'LB', x: 10, y: 32, role: 'WB' },
    { pos: 'CM', x: 66, y: 52, role: 'CM' }, { pos: 'DM', x: 50, y: 45, role: 'DM' }, { pos: 'CM', x: 34, y: 52, role: 'CM' },
    { pos: 'ST', x: 60, y: 86, role: 'ST' }, { pos: 'ST', x: 40, y: 86, role: 'ST' },
  ],
  '5-4-1': [
    { pos: 'GK', x: 50, y: 5, role: 'GK' },
    { pos: 'RB', x: 90, y: 32, role: 'WB' }, { pos: 'CB', x: 70, y: 20, role: 'CD' }, { pos: 'CB', x: 50, y: 17, role: 'CD' }, { pos: 'CB', x: 30, y: 20, role: 'CD' }, { pos: 'LB', x: 10, y: 32, role: 'WB' },
    { pos: 'RW', x: 82, y: 60, role: 'WM' }, { pos: 'CM', x: 62, y: 52, role: 'CM' }, { pos: 'CM', x: 38, y: 52, role: 'CM' }, { pos: 'LW', x: 18, y: 60, role: 'WM' },
    { pos: 'ST', x: 50, y: 88, role: 'ST' },
  ],
  '4-2-2-2': [
    { pos: 'GK', x: 50, y: 5, role: 'GK' },
    { pos: 'RB', x: 85, y: 25, role: 'FB' }, { pos: 'CB', x: 62, y: 20, role: 'CD' }, { pos: 'CB', x: 38, y: 20, role: 'CD' }, { pos: 'LB', x: 15, y: 25, role: 'FB' },
    { pos: 'DM', x: 62, y: 45, role: 'DM' }, { pos: 'DM', x: 38, y: 45, role: 'DM' },
    { pos: 'AM', x: 70, y: 68, role: 'AM' }, { pos: 'AM', x: 30, y: 68, role: 'AM' },
    { pos: 'ST', x: 60, y: 87, role: 'ST' }, { pos: 'ST', x: 40, y: 87, role: 'ST' },
  ],
};
export const FORMATION_NAMES = Object.keys(FORMATIONS);

export const DEFAULT_TACTIC: Tactic = {
  formation: '4-3-3', mentality: 'balanced', tempo: 'normal', width: 'normal', pressing: 'medium', line: 'normal', passing: 'mixed', counter: false, timeWasting: false,
};

export function emptyLineup(): Lineup {
  return { starters: Array(11).fill(null), bench: Array(9).fill(null), captain: null, penaltyTaker: null, freeKickTaker: null, cornerTaker: null };
}

/** Ability at kick-off: overall in the position, scaled by sharpness and morale. Fatigue is modelled by the engine. */
export function kickoffAbility(p: Player, pos: Pos): number {
  return ovrAtPosition(p, pos) * (0.92 + 0.08 * (p.sharpness / 100)) * (0.96 + 0.08 * (p.morale / 100));
}

export function isAvailable(p: Player, compId: string): boolean {
  if (p.injury) return false;
  if ((p.suspension[compId] ?? 0) > 0) return false;
  return true;
}

function availableSquad(club: Club, players: Record<number, Player>, compId: string): Player[] {
  const squad: Player[] = [];
  for (const id of club.players) { const p = players[id]; if (p && isAvailable(p, compId)) squad.push(p); }
  return squad;
}

const FORMATION_POSITIONS = Object.fromEntries(Object.entries(FORMATIONS).map(([name, slots]) => [name, slots.map((s) => POS_INDEX[s.pos])]));
const positionsOf = (formation: string) => FORMATION_POSITIONS[formation] ?? FORMATION_POSITIONS['4-3-3'];
const POSITIONS = ALL_POS.length;

/**
 * Match-day score (condition, sharpness and morale included) of each squad member at each position, as a flat
 * [player × position] table. Goalkeepers only go in goal and nobody else does. `rotate` (0..1) is how much to prefer
 * fresh players.
 */
function scoreSquad(squad: Player[], rotate = 0): Float64Array {
  const scores = new Float64Array(squad.length * POSITIONS).fill(-1);
  for (let i = 0; i < squad.length; i++) {
    const p = squad[i], ratings = positionRatings(p);
    const cond = 0.85 + 0.15 * (p.condition / 100), sharp = 0.92 + 0.08 * (p.sharpness / 100), morale = 0.96 + 0.08 * (p.morale / 100);
    const fresh = rotate > 0 ? 1 - rotate * (1 - p.condition / 100) * 1.5 : 1;
    const gk = p.pos === 'GK';
    for (let pos = gk ? 0 : 1; pos < (gk ? 1 : POSITIONS); pos++) scores[i * POSITIONS + pos] = ratings[pos] * cond * sharp * morale * fresh;
  }
  return scores;
}

/** Fill the slots in order, each with the best remaining player. Returns squad indices, -1 where nobody fits. */
function selectXI(scores: Float64Array, positions: number[]): number[] {
  const picks: number[] = [];
  for (const pos of positions) {
    let best = -1, bestScore = -1;
    for (let i = 0, k = pos; k < scores.length; i++, k += POSITIONS) if (scores[k] > bestScore && !picks.includes(i)) { best = i; bestScore = scores[k]; }
    picks.push(best);
  }
  return picks;
}

/** First player with the highest key, or null for an empty list. */
function bestBy(list: Player[], key: (p: Player) => number): Player | null {
  let best: Player | null = null, bestKey = -Infinity;
  for (const p of list) { const k = key(p); if (k > bestKey) { best = p; bestKey = k; } }
  return best;
}
const penaltySkill = (p: Player) => p.attrs.penalties + p.attrs.composure;
const freeKickSkill = (p: Player) => p.attrs.freeKicks;
const cornerSkill = (p: Player) => p.attrs.corners + p.attrs.crossing;

/** AI picks a lineup for a club: best available XI for its formation, sensible bench. */
export function pickLineup(club: Club, players: Record<number, Player>, compId: string, opts: { rotate?: number } = {}): Lineup {
  const squad = availableSquad(club, players, compId);
  const picks = selectXI(scoreSquad(squad, opts.rotate), positionsOf(club.tactic.formation));
  // Bench: best spare goalkeeper + best remaining by ovr
  const rest = squad.filter((_, i) => !picks.includes(i)).sort((a, b) => b.ovr - a.ovr);
  const gk = rest.find((p) => p.pos === 'GK');
  const bench: (number | null)[] = gk ? [gk.id] : [];
  for (const p of rest) { if (bench.length >= 9) break; if (p.pos !== 'GK') bench.push(p.id); }
  while (bench.length < 9) bench.push(null);

  const xi = picks.filter((i) => i >= 0).map((i) => squad[i]);
  return {
    starters: picks.map((i) => squad[i]?.id ?? null), bench,
    captain: bestBy(xi, (p) => p.attrs.leadership * 2 - p.born)?.id ?? null,
    penaltyTaker: bestBy(xi, penaltySkill)?.id ?? null, freeKickTaker: bestBy(xi, freeKickSkill)?.id ?? null, cornerTaker: bestBy(xi, cornerSkill)?.id ?? null,
  };
}

/** Validate/repair a user lineup: fill nulls / unavailable players with AI picks. */
export function repairLineup(club: Club, players: Record<number, Player>, compId: string): Lineup {
  const positions = positionsOf(club.tactic.formation);
  const lu = club.lineup;
  const squad = availableSquad(club, players, compId);
  const free = new Set(squad.map((p) => p.id));
  const keep = (ids: (number | null)[], n: number) => Array.from({ length: n }, (_, i) => { const id = ids[i] ?? null; return id !== null && free.delete(id) ? id : null; });
  const starters = keep(lu.starters, 11), bench = keep(lu.bench, 9);
  // starters: best spare player for each open slot
  const spare = squad.filter((p) => free.has(p.id));
  const open = starters.flatMap((id, i) => (id === null ? [i] : []));
  selectXI(scoreSquad(spare), open.map((i) => positions[i])).forEach((s, k) => { if (s >= 0) { starters[open[k]] = spare[s].id; free.delete(spare[s].id); } });
  // bench: a goalkeeper first if there is none, then the best of the rest
  for (let i = 0; i < 9; i++) {
    if (bench[i] !== null) continue;
    const needGk = i === 0 && !bench.some((id) => id !== null && players[id]?.pos === 'GK');
    const p = bestBy(spare.filter((x) => free.has(x.id) && (!needGk || x.pos === 'GK')), (x) => x.ovr);
    if (p) { bench[i] = p.id; free.delete(p.id); }
  }
  const xi = starters.filter((x): x is number => x !== null).map((id) => players[id]);
  const role = (id: number | null, skill: (p: Player) => number) => (id !== null && starters.includes(id) ? id : bestBy(xi, skill)?.id ?? null);
  return {
    starters, bench, captain: role(lu.captain, (p) => p.attrs.leadership), penaltyTaker: role(lu.penaltyTaker, penaltySkill),
    freeKickTaker: role(lu.freeKickTaker, freeKickSkill), cornerTaker: role(lu.cornerTaker, cornerSkill),
  };
}

/** AI chooses a tactic based on squad & opponent strength */
export function aiTactic(club: Club, players: Record<number, Player>, strengthDiff: number, rng: () => number): Tactic {
  const t: Tactic = { ...club.tactic };
  if (strengthDiff > 8) t.mentality = rng() < 0.5 ? 'attacking' : 'balanced';
  else if (strengthDiff < -8) t.mentality = rng() < 0.6 ? 'defensive' : 'balanced';
  else t.mentality = 'balanced';
  if (strengthDiff < -12) { t.counter = true; t.line = 'deep'; t.pressing = 'low'; }
  else if (strengthDiff > 10) { t.pressing = 'high'; t.line = 'high'; t.counter = false; }
  else { t.pressing = 'medium'; t.line = 'normal'; t.counter = rng() < 0.3; }
  void players;
  return t;
}

/** Mean overall (in position) of the best XI for a formation */
function xiStrength(squad: Player[], scores: Float64Array, formation: string, empty: number): number {
  const positions = positionsOf(formation);
  let sum = 0, n = 0;
  selectXI(scores, positions).forEach((s, i) => { if (s >= 0) { sum += positionRatings(squad[s])[positions[i]]; n++; } });
  return n ? sum / n : empty;
}

export function squadStrength(club: Club, players: Record<number, Player>): number {
  const squad = availableSquad(club, players, 'ALL');
  return xiStrength(squad, scoreSquad(squad), club.tactic.formation, 40);
}

/** Choose the formation that gets the most out of the squad. */
export function bestFormation(club: Club, players: Record<number, Player>): string {
  const squad = availableSquad(club, players, 'ALL');
  const scores = scoreSquad(squad);
  let best = club.tactic.formation, bestV = -1;
  for (const f of FORMATION_NAMES) {
    const v = xiStrength(squad, scores, f, 0);
    if (v > bestV + 0.15) { bestV = v; best = f; }
  }
  return best;
}
