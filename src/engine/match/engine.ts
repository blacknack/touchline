import { Club, EventType, Fixture, Lineup, MatchEvent, MatchResult, Player, Pos, Tactic, TeamMatchStats } from '../types';
import { RNG, clamp } from '../rng';
import { FORMATIONS, FormationSlot, kickoffAbility } from '../tactics';
import { ovrAtPosition } from '../attributes';
import { say } from './commentary';

export type Side = 'H' | 'A';
const other = (s: Side): Side => (s === 'H' ? 'A' : 'H');

/** Who gets picked for what: weights depend on attributes and on how high up the pitch the slot is. */
type Duty = 'shooter' | 'header' | 'longshot' | 'creator' | 'dribbler' | 'assister' | 'tackler' | 'blocker';

/**
 * A squad member's match state plus everything about him that is constant while he occupies a slot,
 * precomputed because the simulation reads it every minute.
 */
export interface MatchPlayer {
  id: number; p: Player; pos: Pos; slot: number;
  rating: number; minutes: number;
  fatigue: number;                                    // 0..1 remaining energy
  ability: number;                                    // at kick-off, in this position
  drain: number;                                      // energy lost per minute
  att: number; attW: number; mid: number; midW: number; def: number; defW: number; // weighted contributions
  duty: Record<Duty, number>;
}
const NO_DUTY: Record<Duty, number> = { shooter: 0, header: 0, longshot: 0, creator: 0, dribbler: 0, assister: 0, tackler: 0, blocker: 0 };

/** Events that outlive the match for fixtures the user isn't watching ('var' also counts towards added time). */
export const KEY_EVENTS = new Set<EventType>(['goal', 'pen_goal', 'pen_miss', 'pen_saved', 'yellow', 'second_yellow', 'red', 'injury', 'sub', 'penalty_awarded', 'var_overturn', 'shootout_goal', 'shootout_miss', 'et_start', 'halftime', 'fulltime']);
const ADDS_TIME = new Set<EventType>(['goal', 'pen_goal', 'sub', 'injury', 'yellow', 'red', 'var', 'penalty_awarded']);

export interface TeamState {
  side: Side;
  club: Club;
  tactic: Tactic;
  slots: FormationSlot[];
  squad: MatchPlayer[];              // everyone named in the lineup
  onPitch: MatchPlayer[];
  bench: number[];
  subsUsed: number;
  subWindows: number;
  lastSubWindow: string;
  goals: number;
  stats: TeamMatchStats;
  yellow: Set<number>;
  starters: number[];
  benchStart: number[];
  scorers: { playerId: number; minute: number; type: string }[];
  penTaker: number | null;
  fkTaker: number | null;
  ckTaker: number | null;
  // cached strengths
  att: number; mid: number; def: number; aerial: number; pace: number; discipline: number;
  isUser: boolean;
  momentum: number;
}

export interface MatchOptions {
  seed: number;
  homeLineup: Lineup;
  awayLineup: Lineup;
  homeTactic: Tactic;
  awayTactic: Tactic;
  knockout: boolean;         // needs winner: ET + pens
  neutral: boolean;
  userSide: Side | null;
  aggregate?: [number, number]; // first-leg score (home of THIS match first) if second leg
  importance?: number;       // 0.5..1.5
  autoSubs?: boolean;        // let the AI make substitutions for the user's team too
  keyEventsOnly?: boolean;   // don't write commentary that would be thrown away; the match itself is unaffected
}

export interface MinuteSnapshot {
  minute: number; added: number; period: number; score: [number, number]; momentum: number; possession: [number, number]; events: MatchEvent[]; attacking: Side;
}

const MENTALITY_ATT: Record<Tactic['mentality'], number> = { 'very-defensive': 0.78, defensive: 0.89, balanced: 1.0, attacking: 1.1, 'very-attacking': 1.2 };
const MENTALITY_DEF: Record<Tactic['mentality'], number> = { 'very-defensive': 1.14, defensive: 1.07, balanced: 1.0, attacking: 0.93, 'very-attacking': 0.85 };

/** Whether a shoot-out is settled after `kicks` kicks in all: one side is further ahead than the other has kicks left (best of five, then round by round) */
export function shootoutOver(kicks: number, first: number, second: number): boolean {
  const taken = [Math.ceil(kicks / 2), Math.floor(kicks / 2)], rounds = Math.max(5, taken[0]);
  return first > second + rounds - taken[1] || second > first + rounds - taken[0];
}

/** Attack-over-defence ratio, and the powers of it that drive how attacks unfold */
interface Edge { ratio: number; situation: number; shot: number; breakdown: number }

const ATTACK_OUTCOMES = ['shot', 'corner', 'foul', 'offside', 'break'] as const;

export class MatchSim {
  rng: RNG;
  players: Record<number, Player>;
  fixture: Fixture;
  opts: MatchOptions;
  H: TeamState;
  A: TeamState;
  private teams: TeamState[];
  minute = 0;
  added = 0;
  period: 1 | 2 | 3 | 4 | 5 = 1; // 5 = shootout
  addedTime = 0;
  events: MatchEvent[] = [];
  finished = false;
  inShootout = false;
  private edge!: Record<Side, Edge>;
  private pHome!: number; // chance the home side has the ball in a given minute
  private homeAdv: number;
  pens: [number, number] = [0, 0];
  possession: [number, number] = [0, 0];
  lastEventMinute = 0;
  lastAttacking: Side = 'H';
  attendance: number;
  venue: string;

  constructor(players: Record<number, Player>, homeClub: Club, awayClub: Club, fixture: Fixture, opts: MatchOptions) {
    this.players = players;
    this.fixture = fixture;
    this.opts = opts;
    this.rng = new RNG(opts.seed);
    this.homeAdv = opts.neutral ? 1 : 1.08;
    this.H = this.makeTeam('H', homeClub, opts.homeLineup, opts.homeTactic, opts.userSide === 'H');
    this.A = this.makeTeam('A', awayClub, opts.awayLineup, opts.awayTactic, opts.userSide === 'A');
    this.teams = [this.H, this.A];
    this.venue = homeClub.stadium;
    const interest = 0.55 + (homeClub.reputation + awayClub.reputation) / 400 + (opts.importance ?? 1) * 0.1;
    this.attendance = Math.min(homeClub.capacity, Math.round(homeClub.capacity * clamp(interest + this.rng.float(-0.08, 0.08), 0.35, 1)));
    this.recompute(this.H, this.A);
    this.push('kickoff', null, { team: homeClub.name });
  }

  private makeTeam(side: Side, club: Club, lineup: Lineup, tactic: Tactic, isUser: boolean): TeamState {
    const slots = FORMATIONS[tactic.formation] ?? FORMATIONS['4-3-3'];
    const enter = (id: number, rating: number): MatchPlayer => {
      const p = this.players[id];
      return { id, p, pos: p.pos, slot: 0, rating, minutes: 0, fatigue: 0.7 + 0.3 * p.condition / 100, ability: 0, drain: 0, att: 0, attW: 0, mid: 0, midW: 0, def: 0, defW: 0, duty: NO_DUTY };
    };
    const onPitch: MatchPlayer[] = [];
    lineup.starters.forEach((id, i) => { if (id !== null && this.players[id]) onPitch.push(this.place(enter(id, 6.0), slots, i, slots[i]?.pos ?? 'CM')); });
    const bench = lineup.bench.filter((x): x is number => x !== null && !!this.players[x]);
    return {
      side, club, tactic, slots, squad: [...onPitch, ...bench.map((id) => enter(id, 0))], onPitch, bench, subsUsed: 0, subWindows: 0, lastSubWindow: '', goals: 0,
      stats: { possession: 50, shots: 0, onTarget: 0, blocked: 0, xg: 0, corners: 0, fouls: 0, offsides: 0, yellows: 0, reds: 0, saves: 0, bigChances: 0, passes: 0, passAcc: 0, tackles: 0 },
      yellow: new Set(), starters: onPitch.map((o) => o.id), benchStart: bench.slice(),
      scorers: [], penTaker: lineup.penaltyTaker, fkTaker: lineup.freeKickTaker, ckTaker: lineup.cornerTaker,
      att: 0, mid: 0, def: 0, aerial: 0, pace: 0, discipline: 0, isUser, momentum: 0,
    };
  }

  /** Put a player in a slot: how much he contributes to each phase and how likely he is to be involved. */
  private place(o: MatchPlayer, slots: FormationSlot[], slot: number, pos: Pos): MatchPlayer {
    const a = o.p.attrs;
    const y = slots[slot]?.y ?? 50;
    o.slot = slot; o.pos = pos;
    o.ability = kickoffAbility(o.p, pos);
    o.drain = pos === 'GK' ? 0.0015 : 0.0075 * (1.35 - a.stamina / 30);
    // contribution weights by pitch height
    o.attW = y >= 75 ? 1 : y >= 60 ? 0.7 : y >= 45 ? 0.35 : 0.12;
    o.midW = y >= 40 && y <= 70 ? 1 : y > 70 ? 0.45 : 0.4;
    o.defW = y <= 30 ? 1 : y <= 48 ? 0.7 : y <= 62 ? 0.3 : 0.08;
    const attSkill = (a.finishing * 1.2 + a.dribbling + a.technique + a.composure * 0.8 + a.pace * 0.6 + a.vision * 0.5 + a.crossing * 0.3) / 5.4;
    const midSkill = (a.passing * 1.2 + a.vision + a.technique + a.workRate + a.decisions + a.stamina * 0.6 + a.anticipation * 0.5) / 6.3;
    const defSkill = (a.marking * 1.2 + a.tackling * 1.2 + a.positioning * 1.1 + a.anticipation + a.heading * 0.6 + a.strength * 0.6 + a.pace * 0.4) / 6.1;
    o.att = o.attW * attSkill * 5; o.mid = o.midW * midSkill * 5; o.def = o.defW * defSkill * 5;
    const fwd = y >= 80 ? 2.4 : y >= 65 ? 2.0 : y >= 50 ? 1.1 : y >= 40 ? 0.45 : 0.15;
    const back = y <= 30 ? 3 : y <= 50 ? 1.8 : y <= 65 ? 0.9 : 0.3;
    o.duty = {
      shooter: fwd * (a.finishing + a.positioning * 0.8 + a.anticipation * 0.6 + a.composure * 0.4 + 6),
      header: (y >= 15 ? fwd + 0.5 : fwd) * (a.heading * 1.6 + a.jumping + a.strength * 0.5),
      longshot: (y >= 40 && y <= 75 ? 1.5 : 0.7) * (a.longShots * 1.8 + a.technique * 0.4),
      creator: (y >= 40 ? 1.3 : 0.5) * (a.passing + a.vision * 1.3 + a.crossing * 0.6 + a.technique * 0.5),
      dribbler: fwd * (a.dribbling * 1.5 + a.pace + a.flair),
      assister: (y >= 45 ? 1.4 : 0.4) * (a.passing + a.vision * 1.2 + a.crossing * 0.5 + a.technique * 0.4),
      tackler: back * (a.tackling + a.aggression * 0.8 + a.workRate * 0.5 + 5),
      blocker: back * (a.positioning + a.marking + 5),
    };
    return o;
  }

  team(side: Side) { return side === 'H' ? this.H : this.A; }

  /** Team strength aggregates: they change with subs, cards, tactics and fatigue */
  private assess(t: TeamState) {
    let att = 0, attN = 0, mid = 0, midN = 0, def = 0, defN = 0, aerial = 0, outfield = 0, pace = 0, disc = 0;
    for (const o of t.onPitch) {
      if (o.pos === 'GK') continue;
      const a = o.p.attrs;
      const fm = 0.72 + 0.28 * o.fatigue;
      att += o.att * fm; attN += o.attW;
      mid += o.mid * fm; midN += o.midW;
      def += o.def * fm; defN += o.defW;
      aerial += (a.heading + a.jumping + a.strength) / 3 * 5;
      pace += (a.pace + a.acceleration) / 2 * 5;
      disc += a.aggression; outfield++;
    }
    // scale attack/def by number of players (10 men penalty)
    const n = t.onPitch.length;
    const menMul = n >= 11 ? 1 : n === 10 ? 0.86 : n === 9 ? 0.72 : 0.5;
    t.att = (attN ? att / attN : 40) * MENTALITY_ATT[t.tactic.mentality] * menMul;
    t.mid = (midN ? mid / midN : 40) * menMul;
    t.def = (defN ? def / defN : 40) * MENTALITY_DEF[t.tactic.mentality] * (n >= 11 ? 1 : n === 10 ? 0.9 : 0.78);
    t.aerial = outfield ? aerial / outfield : 50;
    t.pace = outfield ? pace / outfield : 50;
    t.discipline = n ? disc / n : 10;
    if (t.tactic.line === 'high') t.def *= 0.97;
    if (t.tactic.line === 'deep') { t.def *= 1.03; t.att *= 0.97; }
    if (t.tactic.pressing === 'high') { t.mid *= 1.05; }
    if (t.tactic.pressing === 'low') { t.mid *= 0.96; t.def *= 1.02; }
    if (t.tactic.width === 'wide') t.att *= 1.02;
  }
  /** Refresh strengths (of one side after a change there, of both as they tire) and what follows from them */
  private recompute(...teams: TeamState[]) {
    for (const t of teams) this.assess(t);
    const { H, A, homeAdv } = this;
    const hm = Math.pow(H.mid * homeAdv, 3), am = Math.pow(A.mid, 3);
    this.pHome = hm / (hm + am);
    const edge = (ratio: number): Edge => ({ ratio, situation: Math.pow(ratio, 1.2), shot: Math.pow(ratio, 0.55), breakdown: Math.pow(ratio, 0.6) });
    this.edge = { H: edge(H.att * homeAdv / A.def), A: edge(A.att / H.def) };
  }

  private scoreStr() { return `${this.H.club.short} ${this.H.goals}-${this.A.goals} ${this.A.club.short}`; }

  push(type: MatchEvent['type'], side: Side | null, ctx: Record<string, any> = {}, ids: { playerId?: number; secondaryId?: number; xg?: number } = {}) {
    if (this.opts.keyEventsOnly && type !== 'var' && !KEY_EVENTS.has(type)) { this.rng.next(); return; } // same draw as picking a line
    const text = say(this.rng, ctx.key ?? type, { score: this.scoreStr(), venue: this.venue, ...ctx });
    const ev: MatchEvent = { minute: this.minute, added: this.added, type, side, text, score: [this.H.goals, this.A.goals], ...ids };
    this.events.push(ev);
  }

  // ───────────────────────── player selection helpers ─────────────────────────
  private pick(t: TeamState, duty: Duty, except?: MatchPlayer): MatchPlayer {
    const booked = duty === 'tackler' ? t.yellow : null; // a booked player holds back
    let total = 0, last = t.onPitch[0];
    for (const o of t.onPitch) if (o.pos !== 'GK' && o !== except) { total += booked?.has(o.id) ? o.duty[duty] * 0.3 : o.duty[duty]; last = o; }
    let r = this.rng.next() * total;
    for (const o of t.onPitch) if (o.pos !== 'GK' && o !== except) { r -= booked?.has(o.id) ? o.duty[duty] * 0.3 : o.duty[duty]; if (r <= 0) return o; }
    return last;
  }
  private gkOf(t: TeamState): MatchPlayer | undefined { for (const o of t.onPitch) if (o.pos === 'GK') return o; }
  /** The nominated set-piece taker if he is still on, otherwise someone suited to it */
  private taker(t: TeamState, nominated: number | null, duty: Duty): MatchPlayer {
    return (nominated && t.onPitch.find((o) => o.id === nominated)) || this.pick(t, duty);
  }

  private rate(o: MatchPlayer, delta: number) { if (o.rating > 0) o.rating = clamp(o.rating + delta * 1.35, 3, 10); }

  // ───────────────────────── main step ─────────────────────────
  /** Advance one minute. Returns snapshot; sets finished when done. */
  step(): MinuteSnapshot {
    const before = this.events.length;
    this.advance();
    return this.snapshot(before);
  }

  private advance() {
    if (this.finished) return;
    if (this.inShootout) { this.shootoutKick(); return; }

    const periodEnd = this.period === 1 ? 45 : this.period === 2 ? 90 : this.period === 3 ? 105 : 120;
    if (this.minute >= periodEnd && this.added >= this.addedTime) {
      this.endPeriod();
      return;
    }
    // advance clock
    if (this.minute < periodEnd) this.minute++;
    else this.added++;
    if (this.minute === periodEnd && this.added === 0) {
      this.addedTime = this.calcAddedTime();
      this.push('added_time', null, { min: this.addedTime });
    }

    this.simulateMinute();
    this.injuryTick();
  }

  private snapshot(from: number): MinuteSnapshot {
    const tot = this.possession[0] + this.possession[1] || 1;
    return { minute: this.minute, added: this.added, period: this.period, score: [this.H.goals, this.A.goals], momentum: this.H.momentum - this.A.momentum, possession: [Math.round(100 * this.possession[0] / tot), Math.round(100 * this.possession[1] / tot)], events: this.events.slice(from), attacking: this.lastAttacking };
  }

  private calcAddedTime(): number {
    const base = this.period === 1 ? 1.6 : this.period === 2 ? 4.2 : 1.2;
    const recent = this.events.filter((e) => e.minute > this.minute - 45 && ADDS_TIME.has(e.type)).length;
    return clamp(Math.round(base + recent * 0.35 + this.rng.float(-0.8, 1.2)), 1, 9);
  }

  private endPeriod() {
    this.added = 0; this.addedTime = 0;
    if (this.period === 1) { this.period = 2; this.push('halftime', null, {}); this.halfTimeRecovery(); return; }
    if (this.period === 2) {
      if (this.needsWinner()) { this.period = 3; this.push('et_start', null, {}); this.halfTimeRecovery(0.3); return; }
      this.finish(); return;
    }
    if (this.period === 3) { this.period = 4; this.push('et_half', null, {}); return; }
    if (this.period === 4) {
      if (this.needsWinner()) { this.push('et_end', null, {}); this.startShootout(); return; }
      this.finish(); return;
    }
  }

  private halfTimeRecovery(mul = 1) {
    for (const t of [this.H, this.A]) for (const o of t.onPitch) o.fatigue = clamp(o.fatigue + 0.06 * mul, 0, 1);
  }

  /** Whether a winner is required and the tie is level */
  private needsWinner(): boolean {
    if (!this.opts.knockout) return false;
    const agg = this.opts.aggregate;
    let h = this.H.goals, a = this.A.goals;
    if (agg) { h += agg[0]; a += agg[1]; }
    return h === a;
  }

  private finish() {
    this.finished = true;
    this.push('fulltime', null, {});
  }

  // ───────────────────────── shootout ─────────────────────────
  private shootoutOrder: [MatchPlayer[], MatchPlayer[]] = [[], []];
  shootoutIdx = 0;
  private shootoutFirst: Side = 'H';
  private startShootout() {
    this.inShootout = true; this.period = 5;
    this.push('shootout_start', null, { key: 'et_end' });
    const skill = (o: MatchPlayer) => o.p.attrs.penalties + o.p.attrs.composure;
    const order = (t: TeamState) => t.onPitch.filter((o) => o.pos !== 'GK').sort((a, b) => skill(b) - skill(a));
    this.shootoutFirst = this.rng.chance(0.5) ? 'H' : 'A';
    this.shootoutOrder = [order(this.H), order(this.A)];
    this.shootoutIdx = 0;
  }
  private shootoutKick() {
    const kickN = Math.floor(this.shootoutIdx / 2);
    const sideIdx = this.shootoutIdx % 2;
    const side: Side = sideIdx === 0 ? this.shootoutFirst : other(this.shootoutFirst);
    const list = this.shootoutOrder[side === 'H' ? 0 : 1];
    const taker = list[kickN % Math.max(1, list.length)];
    const gk = this.gkOf(this.team(other(side)));
    const a = taker.p.attrs;
    const skill = (a.penalties * 1.2 + a.composure) / 2.2;
    const gkSkill = gk ? (gk.p.attrs.reflexes + gk.p.attrs.oneOnOnes * 0.5 + gk.p.attrs.agility * 0.5) / 2 : 8;
    const pressure = kickN >= 4 ? 0.03 : 0;
    const pScore = clamp(0.62 + (skill - 10) * 0.02 - (gkSkill - 10) * 0.012 - pressure, 0.45, 0.92);
    const idx = side === 'H' ? 0 : 1;
    if (this.rng.chance(pScore)) { this.pens[idx]++; this.push('shootout_goal', side, { p: taker.p.name, score: `${this.pens[0]}-${this.pens[1]}` }, { playerId: taker.id }); }
    else { this.push('shootout_miss', side, { p: taker.p.name, gk: gk?.p.name }, { playerId: taker.id }); if (gk && this.rng.chance(0.6)) this.rate(gk, 0.3); }
    this.shootoutIdx++;
    const [first, second] = this.shootoutFirst === 'H' ? this.pens : [this.pens[1], this.pens[0]];
    if (shootoutOver(this.shootoutIdx, first, second)) { this.inShootout = false; this.finished = true; this.push('shootout_end', null, { key: 'fulltime', score: `${this.scoreStr()} (${this.pens[0]}-${this.pens[1]} on penalties)` }); }
  }

  // ───────────────────────── minute simulation ─────────────────────────
  private simulateMinute() {
    const H = this.H, A = this.A;
    const rng = this.rng;
    // fatigue drain
    for (const t of this.teams) {
      const tempoMul = t.tactic.tempo === 'fast' ? 1.15 : t.tactic.tempo === 'slow' ? 0.9 : 1;
      const pressMul = t.tactic.pressing === 'high' ? 1.2 : t.tactic.pressing === 'low' ? 0.9 : 1;
      const etMul = this.period >= 3 ? 1.3 : 1;
      for (const o of t.onPitch) {
        o.fatigue = Math.max(0.05, o.fatigue - o.drain * tempoMul * pressMul * etMul);
        o.minutes++;
        if (this.period <= 2) o.rating = Math.min(10, o.rating + 0.0045);
      }
    }
    if (this.minute % 5 === 0) this.recompute(H, A);
    // AI subs / tactics
    if (this.period <= 4 && this.added === 0) this.aiDecisions();

    // possession share this minute
    const attacking: Side = rng.chance(this.pHome) ? 'H' : 'A';
    this.lastAttacking = attacking;
    const T = this.team(attacking), D = this.team(other(attacking));
    this.possession[attacking === 'H' ? 0 : 1] += 1;
    T.momentum = clamp(T.momentum * 0.9 + 0.1, -1, 1); D.momentum = clamp(D.momentum * 0.9 - 0.05, -1, 1);

    // chance to create an attacking situation this minute
    const tempo = T.tactic.tempo === 'fast' ? 1.12 : T.tactic.tempo === 'slow' ? 0.9 : 1;
    const oppPress = D.tactic.pressing === 'high' ? 1.06 : 1;
    const counterBonus = T.tactic.counter && D.tactic.mentality !== 'defensive' && D.tactic.mentality !== 'very-defensive' && D.tactic.line === 'high' ? 1.12 : 1;
    const waste = T.tactic.timeWasting && this.period === 2 && this.minute > 70 ? 0.7 : 1;
    // quality ratio: attack vs defence
    const edge = this.edge[attacking];
    const situationP = clamp(0.55 * tempo * oppPress * counterBonus * waste * edge.situation * (this.period >= 3 ? 0.8 : 1), 0.05, 0.75);
    if (!rng.chance(situationP)) {
      // quiet minute: occasional foul / commentary
      if (rng.chance(0.30)) this.foul(D, T, 'midfield');
      else if (rng.chance(0.05) && this.minute - this.lastEventMinute > 6) { this.lastEventMinute = this.minute; this.push('commentary', null, { key: T.momentum > 0.5 ? 'pressure' : 'quiet', team: T.club.name }); }
      return;
    }
    this.attack(T, D, edge);
  }

  private attack(T: TeamState, D: TeamState, edge: Edge) {
    const rng = this.rng;
    // Resolve the attacking move: outcomes weighted
    const dPress = D.tactic.pressing;
    const wShot = 0.42 * edge.shot;
    const wCorner = 0.20;
    const wFoulAtt = 0.15 * (1 + (D.discipline - 10) * 0.03);
    const wOffside = 0.08 * (D.tactic.line === 'high' ? 1.5 : D.tactic.line === 'deep' ? 0.6 : 1) * (T.pace > D.pace ? 1.15 : 0.9);
    const wBreak = 0.32 * (dPress === 'high' ? 1.1 : 1) / edge.breakdown;
    const outcome = rng.weighted(ATTACK_OUTCOMES, [wShot, wCorner, wFoulAtt, wOffside, wBreak]);
    switch (outcome) {
      case 'shot': this.shot(T, D, 'open'); break;
      case 'corner': this.corner(T, D); break;
      case 'foul': this.foul(D, T, 'attack'); break;
      case 'offside': { const o = this.pick(T, 'shooter'); T.stats.offsides++; this.push('offside', T.side, { p: o.p.name }, { playerId: o.id }); break; }
      default: { // attack breaks down: defensive credit
        const d = this.pick(D, 'tackler'); D.stats.tackles++; this.rate(d, 0.05); break;
      }
    }
  }

  private corner(T: TeamState, D: TeamState) {
    const rng = this.rng;
    T.stats.corners++;
    this.push('corner', T.side, { team: T.club.name });
    const taker = this.taker(T, T.ckTaker, 'creator');
    const deliver = (taker.p.attrs.corners + taker.p.attrs.crossing) / 2;
    // aerial duel
    const aerialRatio = (T.aerial + deliver * 2) / (D.aerial + (this.gkOf(D)?.p.attrs.command ?? 12) * 2.5);
    const pChance = clamp(0.20 * Math.pow(aerialRatio, 1.5), 0.05, 0.42);
    if (rng.chance(pChance)) {
      const header = rng.chance(0.72);
      this.shot(T, D, header ? 'header' : 'setpiece', taker);
    } else if (rng.chance(0.12)) {
      this.push('commentary', T.side, { key: 'quiet', team: T.club.name });
    }
  }

  private foul(F: TeamState, V: TeamState, zone: 'midfield' | 'attack') {
    // F fouls V
    const rng = this.rng;
    const d = this.pick(F, 'tackler');
    const v = this.pick(V, zone === 'attack' ? 'dribbler' : 'creator');
    F.stats.fouls++;
    const who = { team: V.club.name, p: v.p.name, d: d.p.name }, ids = { playerId: v.id, secondaryId: d.id };
    // penalty?
    const inBox = zone === 'attack' && rng.chance(0.042);
    if (inBox) {
      this.push('penalty_awarded', V.side, who, ids);
      if (rng.chance(0.55)) this.card(F, d, 'yellow', v); else if (rng.chance(0.08)) this.card(F, d, 'red', v);
      this.penalty(V, F);
      return;
    }
    const aggr = d.p.attrs.aggression;
    const yellowP = clamp(0.115 + (aggr - 10) * 0.012 + (zone === 'attack' ? 0.08 : 0) + (this.period >= 2 && this.minute > 75 ? 0.04 : 0), 0.05, 0.45) * (F.yellow.has(d.id) ? 0.45 : 1);
    const redP = 0.0028 + (aggr > 15 ? 0.003 : 0);
    const r = rng.next();
    if (r < redP) { this.push('foul', V.side, who, ids); this.card(F, d, 'red', v); }
    else if (r < redP + yellowP) { this.card(F, d, 'yellow', v); }
    else if (zone === 'attack') { this.push('freekick', V.side, who, ids); }
    else if (rng.chance(0.35)) { this.push('foul', V.side, who, ids); }
    // free kick opportunity in attack zone
    if (zone === 'attack') {
      const direct = rng.chance(0.3);
      if (direct) {
        this.shot(V, F, 'freekick', this.taker(V, V.fkTaker, 'creator'));
      } else if (rng.chance(0.4)) {
        // cross from free kick -> header chance
        const aerialRatio = V.aerial / (F.aerial + 15);
        if (rng.chance(clamp(0.22 * aerialRatio, 0.05, 0.4))) this.shot(V, F, 'header', V.onPitch.find((o) => o.id === V.fkTaker));
      }
    }
  }

  private card(t: TeamState, o: MatchPlayer, kind: 'yellow' | 'red', victim: MatchPlayer) {
    const ctx = { d: o.p.name, opp: t.club.name, p: victim.p.name }, ids = { playerId: o.id, secondaryId: victim.id };
    const second = kind === 'yellow' && t.yellow.has(o.id);
    if (kind === 'yellow') { t.yellow.add(o.id); t.stats.yellows++; }
    this.push(second ? 'second_yellow' : kind, t.side, ctx, ids);
    if (kind === 'yellow' && !second) { this.rate(o, -0.2); return; }
    t.stats.reds++;
    t.onPitch = t.onPitch.filter((x) => x !== o);
    this.rate(o, -1.2);
    this.recompute(t);
    if (!t.isUser) t.tactic = { ...t.tactic, mentality: t.tactic.mentality === 'attacking' || t.tactic.mentality === 'very-attacking' ? 'balanced' : 'defensive' };
  }

  private penalty(T: TeamState, D: TeamState) {
    const rng = this.rng;
    const taker = this.taker(T, T.penTaker, 'shooter');
    const gk = this.gkOf(D);
    const skill = (taker.p.attrs.penalties * 1.3 + taker.p.attrs.composure) / 2.3;
    const gkSkill = gk ? (gk.p.attrs.reflexes + gk.p.attrs.oneOnOnes * 0.6 + gk.p.attrs.agility * 0.4) / 2 : 8;
    const pGoal = clamp(0.70 + (skill - 11) * 0.022 - (gkSkill - 11) * 0.012, 0.5, 0.92);
    T.stats.shots++; T.stats.xg += 0.76;
    const r = rng.next();
    if (r < pGoal) {
      T.stats.onTarget++;
      this.goal(T, D, taker, undefined, 'pen', 0.76);
    } else if (r < pGoal + (1 - pGoal) * 0.6 && gk) {
      T.stats.onTarget++; D.stats.saves++;
      this.push('pen_saved', T.side, { p: taker.p.name, gk: gk.p.name }, { playerId: taker.id, secondaryId: gk.id, xg: 0.76 });
      this.rate(gk, 0.9); this.rate(taker, -0.5);
      if (rng.chance(0.25)) this.shot(T, D, 'rebound');
    } else {
      this.push('pen_miss', T.side, { p: taker.p.name, opp: D.club.name }, { playerId: taker.id, xg: 0.76 });
      this.rate(taker, -0.6);
    }
  }

  /** `server` is the free-kick taker for a direct free kick, otherwise whoever delivered the set piece */
  private shot(T: TeamState, D: TeamState, kind: 'open' | 'header' | 'setpiece' | 'freekick' | 'rebound', server?: MatchPlayer) {
    const rng = this.rng;
    const gk = this.gkOf(D);
    let shooter: MatchPlayer;
    let assist: MatchPlayer | undefined;
    let xg: number;
    let big = false;
    let type: typeof kind | 'longshot' = kind;
    if (kind === 'freekick') {
      shooter = server ?? this.pick(T, 'creator'); xg = 0.055;
    } else if (kind === 'header' || kind === 'setpiece') {
      shooter = this.pick(T, kind === 'header' ? 'header' : 'shooter'); xg = kind === 'header' ? 0.10 : 0.13;
      if (server !== shooter) assist = server;
    } else if (kind === 'rebound') {
      shooter = this.pick(T, 'shooter'); xg = 0.3; big = true;
    } else {
      // open play: choose chance type
      const edge = this.edge[T.side];
      const longP = 0.22 * (T.tactic.mentality === 'very-attacking' ? 0.8 : 1);
      const bigP = clamp(0.13 * edge.situation * (T.tactic.counter ? 1.15 : 1), 0.05, 0.35);
      const r = rng.next();
      if (r < longP) { shooter = this.pick(T, 'longshot'); xg = 0.03; type = 'longshot'; }
      else if (r < longP + bigP) { shooter = this.pick(T, 'shooter'); xg = 0.33; big = true; }
      else { shooter = this.pick(T, 'shooter'); xg = 0.075; }
      if (rng.chance(type === 'longshot' ? 0.5 : 0.82)) assist = this.pick(T, 'assister', shooter);
    }
    const a = shooter.p.attrs, g = gk?.p.attrs;
    // shot quality modifiers
    const finishing = type === 'header' ? (a.heading * 1.3 + a.jumping * 0.4 + a.composure * 0.3) / 2 : type === 'longshot' ? (a.longShots * 1.3 + a.technique * 0.5) / 1.8 : type === 'freekick' ? (a.freeKicks * 1.5 + a.technique * 0.5) / 2 : (a.finishing * 1.3 + a.composure * 0.7 + a.technique * 0.3) / 2.3;
    const fatigueMul = 0.85 + 0.15 * shooter.fatigue;
    const gkQ = g ? (g.reflexes * 1.2 + g.positioning * 0.8 + g.oneOnOnes * (big ? 1 : 0.4) + g.handling * 0.4 + g.aerialReach * (type === 'header' ? 0.8 : 0.2)) / (big ? 4.2 : 3.4) : 6;
    const defQ = D.def / 5; // ~10-16
    // xG adjusted by finishing/defence
    const shotXg = clamp(xg * (0.7 + finishing / 30) * fatigueMul, 0.01, 0.85);
    T.stats.shots++; T.stats.xg += shotXg * 0.85; if (big) T.stats.bigChances++;

    // outcome branch: blocked / off-target / on-target(save|goal|post)
    const blockP = type === 'longshot' ? 0.32 : type === 'freekick' ? 0.24 : big ? 0.08 : 0.24;
    const offP = type === 'longshot' ? 0.44 : type === 'header' ? 0.47 : type === 'freekick' ? 0.44 : big ? 0.26 : 0.40;
    const accMul = clamp(1 - (finishing - 12) * 0.03, 0.75, 1.25);
    const r = rng.next();
    if (r < blockP * (defQ / 12)) {
      const d = this.pick(D, 'blocker'); D.stats.tackles++; T.stats.blocked++;
      this.push('shot_blocked', T.side, { p: shooter.p.name, d: d.p.name }, { playerId: shooter.id, secondaryId: d.id, xg: shotXg });
      this.rate(d, 0.12);
      if (rng.chance(big ? 0.35 : 0.22)) this.corner(T, D);
      return;
    }
    if (r < blockP * (defQ / 12) + offP * accMul) {
      this.push(big ? 'chance_miss' : 'shot_off', T.side, { p: shooter.p.name }, { playerId: shooter.id, xg: shotXg });
      this.rate(shooter, big ? -0.35 : -0.05);
      return;
    }
    // on target
    T.stats.onTarget++;
    // goal probability given on target
    const gkFactor = clamp(1 - (gkQ - 12) * 0.045, 0.6, 1.35);
    let pGoal = clamp(shotXg / (1 - offP * accMul - blockP * defQ / 12) * gkFactor * 1.04, 0.05, 0.9);
    if (type === 'freekick') pGoal = clamp(pGoal * 0.9, 0.05, 0.5);
    const r2 = rng.next();
    if (r2 < pGoal) {
      // VAR check on ~8% of goals; 25% of checks overturn
      if (rng.chance(0.08)) {
        this.push('var', T.side, {});
        if (rng.chance(0.28)) { this.push('var_overturn', T.side, { key: 'var_overturn' }); T.stats.offsides++; return; }
      }
      this.goal(T, D, shooter, assist, type, shotXg);
      return;
    }
    if (rng.chance(0.06)) {
      this.push('post', T.side, { p: shooter.p.name, gk: gk?.p.name, team: T.club.name }, { playerId: shooter.id, xg: shotXg });
      if (rng.chance(0.3)) this.shot(T, D, 'rebound');
      return;
    }
    // save
    D.stats.saves++;
    const bigSave = big || shotXg > 0.25;
    if (gk) {
      this.push(bigSave ? 'big_save' : 'save', T.side, { p: shooter.p.name, gk: gk.p.name }, { playerId: shooter.id, secondaryId: gk.id, xg: shotXg });
      this.rate(gk, bigSave ? 0.45 : 0.15);
      this.rate(shooter, bigSave ? -0.1 : 0.05);
      if (bigSave && rng.chance(0.3)) this.corner(T, D);
      else if (rng.chance(0.12)) this.shot(T, D, 'rebound');
    }
  }

  private goal(T: TeamState, D: TeamState, scorer: MatchPlayer, assist: MatchPlayer | undefined, type: string, xg: number) {
    T.goals++;
    const gk = this.gkOf(D);
    const key = type === 'pen' ? 'pen_goal' : type === 'header' ? 'header_goal' : type === 'longshot' ? 'longshot_goal' : type === 'freekick' ? 'fk_goal' : assist ? 'goal' : 'goal_no_assist';
    this.push(type === 'pen' ? 'pen_goal' : 'goal', T.side, { key, p: scorer.p.name, a: assist?.p.name, team: T.club.name, gk: gk?.p.name ?? 'the keeper' }, { playerId: scorer.id, secondaryId: assist?.id, xg });
    T.scorers.push({ playerId: scorer.id, minute: this.minute + (this.added ? this.added / 100 : 0), type });
    this.rate(scorer, 1.0);
    if (assist) this.rate(assist, 0.6);
    if (gk) this.rate(gk, -0.25);
    for (const o of D.onPitch) if (o.pos === 'CB') this.rate(o, -0.12);
    for (const o of T.onPitch) this.rate(o, 0.06);
    T.momentum = clamp(T.momentum + 0.5, -1, 1); D.momentum = clamp(D.momentum - 0.3, -1, 1);
  }

  // ───────────────────────── substitutions / tactics ─────────────────────────
  /** Five substitutes in three stoppages; the breaks between periods don't count as one */
  canSub(t: TeamState): boolean { return t.subsUsed < 5 && t.bench.length > 0 && (t.subWindows < 3 || this.atBreak() || t.lastSubWindow === this.clock()); }
  private clock() { return `${this.period}:${this.minute}+${this.added}`; }
  private atBreak() { return this.added === 0 && this.minute === (this.period === 2 ? 45 : this.period === 3 ? 90 : this.period === 4 ? 105 : -1); }

  substitute(side: Side, outId: number, inId: number, newPos?: Pos): boolean {
    const t = this.team(side);
    if (!this.canSub(t)) return false;
    const outIdx = t.onPitch.findIndex((o) => o.id === outId);
    if (outIdx < 0 || !t.bench.includes(inId)) return false;
    const out = t.onPitch[outIdx], sub = t.squad.find((o) => o.id === inId)!;
    sub.rating = 6.0;
    t.onPitch[outIdx] = this.place(sub, t.slots, out.slot, newPos ?? (sub.p.pos === 'GK' ? 'GK' : out.pos));
    t.bench = t.bench.filter((x) => x !== inId);
    t.subsUsed++;
    if (!this.atBreak() && t.lastSubWindow !== this.clock()) { t.subWindows++; t.lastSubWindow = this.clock(); }
    this.push('sub', side, { team: t.club.name, p: sub.p.name, a: out.p.name }, { playerId: inId, secondaryId: outId });
    this.recompute(t);
    return true;
  }

  setTactic(side: Side, tactic: Tactic) {
    const t = this.team(side);
    const oldF = t.tactic.formation;
    t.tactic = { ...tactic };
    if (tactic.formation !== oldF && FORMATIONS[tactic.formation]) {
      t.slots = FORMATIONS[tactic.formation];
      // remap players to closest slots
      this.remapSlots(t);
    }
    this.push('tactic', side, { team: t.club.name });
    this.recompute(t);
  }

  private remapSlots(t: TeamState) {
    const { slots } = t;
    const free = new Set(slots.keys());
    const gk = t.onPitch.find((o) => o.pos === 'GK');
    if (gk) { this.place(gk, slots, 0, 'GK'); free.delete(0); }
    const assigned = gk ? [gk] : [];
    for (const o of t.onPitch) {
      if (o === gk) continue;
      let best = -1, bestV = -1;
      for (const i of free) {
        const v = slots[i].pos === 'GK' ? -1 : ovrAtPosition(o.p, slots[i].pos);
        if (v > bestV) { bestV = v; best = i; }
      }
      if (best >= 0) { assigned.push(this.place(o, slots, best, slots[best].pos)); free.delete(best); }
    }
    t.onPitch = assigned;
  }

  private aiDecisions() {
    for (const t of this.teams) {
      if (t.isUser && !this.opts.autoSubs) continue;
      const opp = this.team(other(t.side));
      const diff = t.goals - opp.goals;
      // tactical mentality shifts
      if (this.minute >= 70 && diff < 0 && t.tactic.mentality !== 'very-attacking') {
        if (this.minute >= 80 || this.rng.chance(0.15)) { t.tactic = { ...t.tactic, mentality: this.minute >= 85 ? 'very-attacking' : 'attacking', pressing: 'high', line: 'high' }; this.recompute(t); }
      } else if (this.minute >= 80 && diff > 0 && t.tactic.mentality !== 'defensive' && this.rng.chance(0.3)) {
        t.tactic = { ...t.tactic, mentality: 'defensive', timeWasting: true }; this.recompute(t);
      }
      // substitutions
      if (!this.canSub(t)) continue;
      if (this.minute < 46 && !(this.period === 2 && this.minute === 46)) {
        // injuries are handled elsewhere; first-half subs only for injuries
        continue;
      }
      const wantSubs = (this.minute >= 58 && this.rng.chance(0.075)) || (this.minute >= 72 && this.rng.chance(0.16)) || (this.minute === 46 && this.rng.chance(0.28));
      if (!wantSubs) continue;
      const nSubs = this.minute >= 68 && t.subsUsed <= 3 && this.rng.chance(0.65) ? 2 : 1;
      for (let k = 0; k < nSubs; k++) this.aiMakeSub(t, diff);
    }
  }

  private aiMakeSub(t: TeamState, diff: number) {
    if (!this.canSub(t)) return;
    // candidate out: most tired outfield or poor-rated; if losing prefer replacing defender with attacker
    let out: MatchPlayer | null = null, worst = -Infinity;
    for (const o of t.onPitch) {
      if (o.pos === 'GK') continue;
      const y = t.slots[o.slot]?.y ?? 50;
      let s = (1 - o.fatigue) * 3 + (6.5 - o.rating) * 0.8 + (t.yellow.has(o.id) ? 0.5 : 0);
      if (diff < 0 && y < 45) s += 0.8;
      if (diff > 0 && y > 70) s += 0.5;
      if (s > worst) { worst = s; out = o; }
    }
    if (!out) return;
    // candidate in: best bench player for that slot; if losing, prefer attackers
    let best: Player | null = null, bestV = -1;
    for (const { p, id, fatigue } of t.squad) {
      if (p.pos === 'GK' || !t.bench.includes(id)) continue;
      let v = ovrAtPosition(p, out.pos) * (0.85 + 0.15 * fatigue);
      if (diff < 0 && (p.pos === 'ST' || p.pos === 'LW' || p.pos === 'RW' || p.pos === 'AM')) v *= 1.12;
      if (diff > 0 && (p.pos === 'CB' || p.pos === 'DM')) v *= 1.08;
      if (v > bestV) { bestV = v; best = p; }
    }
    if (!best) return;
    const forward = best.pos === 'ST' || best.pos === 'AM' || best.pos === 'LW' || best.pos === 'RW';
    const newPos: Pos = !(diff < 0 && forward) && ovrAtPosition(best, out.pos) >= best.ovr * 0.9 ? out.pos : best.pos;
    this.substitute(t.side, out.id, best.id, newPos);
  }

  /** Injury check each minute */
  private injuryTick() {
    for (const t of this.teams) {
      for (const o of t.onPitch) {
        if (this.rng.chance(0.00018 * (o.fatigue < 0.4 ? 1.8 : 1))) {
          this.push('injury', t.side, { p: o.p.name, team: t.club.name }, { playerId: o.id });
          this.injured.push({ id: o.id, side: t.side, minute: this.minute });
          if (!t.isUser || this.opts.autoSubs) {
            // AI sub for injury
            if (this.canSub(t)) {
              let best: number | null = null, bv = -1;
              for (const id of t.bench) { const v = ovrAtPosition(this.players[id], o.pos); if ((o.pos === 'GK') === (this.players[id].pos === 'GK') && v > bv) { bv = v; best = id; } }
              if (best !== null) this.substitute(t.side, o.id, best, o.pos);
            } else { t.onPitch = t.onPitch.filter((x) => x.id !== o.id); this.recompute(t); }
          } else {
            // user's injured player can't continue at full ability; mark heavy fatigue — UI prompts sub
            o.fatigue = 0.1;
          }
          return;
        }
      }
    }
  }
  injured: { id: number; side: Side; minute: number }[] = [];

  // ───────────────────────── result ─────────────────────────
  result(): MatchResult {
    const H = this.H, A = this.A;
    const tot = this.possession[0] + this.possession[1] || 1;
    H.stats.possession = Math.round(100 * this.possession[0] / tot); A.stats.possession = 100 - H.stats.possession;
    for (const t of [H, A]) { t.stats.passes = Math.round(t.stats.possession * 6 + t.mid * 1.5); t.stats.passAcc = Math.round(clamp(70 + (t.mid - 60) * 0.6, 60, 93)); }
    const ratings: Record<number, number> = {};
    const minutes: Record<number, number> = {};
    for (const t of [H, A]) {
      const diff = t.goals - this.team(other(t.side)).goals;
      const cleanSheet = this.team(other(t.side)).goals === 0;
      for (const o of t.squad.filter((x) => x.minutes > 0).sort((a, b) => a.id - b.id)) {
        let r = o.rating;
        // participation shaping: short cameos regress to 6.3
        const m = Math.min(o.minutes, this.period >= 3 ? 120 : 90);
        if (m < 20) r = 6.3 + (r - 6.3) * (m / 20);
        // team result influence
        r += diff > 0 ? 0.25 : diff < 0 ? -0.2 : 0;
        // clean sheet bonus for defenders/GK
        const pos = o.p.pos;
        if (cleanSheet && (pos === 'GK' || pos === 'CB' || pos === 'LB' || pos === 'RB') && m >= 60) r += 0.4;
        ratings[o.id] = Math.round(clamp(r + this.rng.float(-0.15, 0.15), 3, 10) * 10) / 10;
        minutes[o.id] = m;
      }
    }
    // MOTM: highest rating, tie-break winners
    let motm = -1, best = -1;
    for (const id of Object.keys(ratings).map(Number)) if (ratings[id] > best) { best = ratings[id]; motm = id; }
    let winner: number | null = null;
    if (this.opts.knockout) {
      let hg = H.goals, ag = A.goals;
      if (this.opts.aggregate) { hg += this.opts.aggregate[0]; ag += this.opts.aggregate[1]; }
      if (hg > ag) winner = H.club.id; else if (ag > hg) winner = A.club.id;
      else winner = this.pens[0] > this.pens[1] ? H.club.id : A.club.id;
    } else winner = H.goals > A.goals ? H.club.id : A.goals > H.goals ? A.club.id : null;
    const et = this.period >= 3;
    const ft = this.events.find((e) => e.type === 'et_start');
    const ftScore = ft ? (ft.score as [number, number]) : [H.goals, A.goals];
    return {
      fixtureId: this.fixture.id, homeId: H.club.id, awayId: A.club.id, hg: H.goals, ag: A.goals, ftHg: ftScore[0], ftAg: ftScore[1], et,
      pens: this.shootoutIdx > 0 ? [this.pens[0], this.pens[1]] : undefined, winnerId: winner, events: this.events,
      stats: { H: H.stats, A: A.stats }, ratings, minutes, lineups: { H: H.starters, A: A.starters }, benches: { H: H.benchStart, A: A.benchStart },
      motm, attendance: this.attendance, scorers: { H: H.scorers, A: A.scorers },
    };
  }

  /** Run to completion */
  runAll(): MatchResult {
    while (!this.finished) this.advance();
    return this.result();
  }
}
