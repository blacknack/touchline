// One property for each bug that has been fixed, so that none of them can come back.
// (Clashing dates, uneven European home games and shoot-outs are in proofs.test.ts; statistics and substitutions in match.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { dayToDate } from '../src/engine/attributes';
import { contractExpiry, developPlayer } from '../src/engine/development';
import { leagueOrder } from '../src/engine/competitions';
import { createGame, migrate } from '../src/engine/game';
import { RNG } from '../src/engine/rng';
import { calendarFor, startSeason } from '../src/engine/season';
import { applyResult, nextUserFixture, seasonRollover, simulateAIFixture } from '../src/engine/sim';
import { takeJob } from '../src/engine/jobs';
import { canSpare, fillSquads, makeFreeAgent } from '../src/engine/squads';
import { completeTransfer, makeOffer, offerContract, processOffersAI, releasePlayer, settleOffer, weeklyTransfers } from '../src/engine/transfers';
import { Club, GameState, Player } from '../src/engine/types';
import { generatePlayer } from '../src/engine/world';
import { unfinished, violations } from './invariants';
import { digest, newGame, playDay } from './play';

const template = createGame(5, 1, 'Test');
const fresh = () => structuredClone(template);
const clubsOf = (s: GameState) => Object.values(s.clubs);
const user = (s: GameState) => s.clubs[s.manager.clubId];
const ok = (s: GameState) => assert.deepEqual(violations(s).slice(0, 5), []);
const pick = fc.nat(1e6);
const at = <T>(list: T[], i: number): T => list[i % list.length];
const squadOf = (s: GameState, c: Club): Player[] => c.players.map((id) => s.players[id]);
const quick = { numRuns: 25 };

test('a ban is never served in the match that caused it, and is by anyone who sits a match out', async () => {
  const s = fresh(), league = s.competitions.ENG1;
  await fc.assert(fc.property(pick, pick, fc.nat(3), fc.constantFrom('red', 'second_yellow'), (i, j, ban, card) => {
    const f = s.fixtures[at(league.seasonFixtures, i)], copy = { ...f };
    const r = simulateAIFixture(s, copy), sat = squadOf(s, s.clubs[f.homeId]).filter((p) => !r.minutes[p.id]);
    const [off, out] = [at(sat, j), at(sat, j + 1)];
    off.suspension = {}; out.suspension = { ENG1: ban };
    // sent off within a minute of coming on: no minutes to his name
    applyResult(s, copy, { ...r, events: [{ minute: 70, added: 0, type: card as 'red', side: 'H', playerId: off.id, text: '' }] });
    assert.ok(off.suspension.ENG1 >= 1);
    assert.equal(out.suspension.ENG1, Math.max(0, ban - 1));
  }), quick);
});

test('goalkeepers are credited with the saves they made', async () => {
  const s = fresh();
  await fc.assert(fc.property(pick, (i) => {
    const f = { ...s.fixtures[at(s.competitions.ESP1.seasonFixtures, i)] }, before = new Map(Object.values(s.players).map((p) => [p.id, p.stats.ALL?.saves ?? 0]));
    const r = simulateAIFixture(s, f);
    for (const [side, id] of [['H', f.homeId], ['A', f.awayId]] as const) for (const p of squadOf(s, s.clubs[id])) if (p.pos === 'GK' && r.minutes[p.id]) assert.equal(p.stats.ALL.saves - before.get(p.id)!, r.stats[side].saves);
  }), quick);
});

test('generated players are the age asked for, on terms that have not run out, in any year', async () => {
  await fc.assert(fc.property(fc.integer({ min: 0, max: 365 * 60 }), pick, fc.integer({ min: 16, max: 34 }), (day, seed, age) => {
    const p = generatePlayer(null, new RNG(seed), 1, 'ENG', 70, 'CM', 60, day, [age, age]), year = dayToDate(day).getUTCFullYear();
    assert.equal(year - p.born, age);
    assert.ok(p.contractEnd > year && p.contractEnd <= year + 5);
  }));
});

test('potential is never below ability', async () => {
  const s = fresh(), all = Object.values(s.players);
  await fc.assert(fc.property(pick, pick, fc.integer({ min: 0, max: 12 }), (i, seed, years) => {
    const p = structuredClone(at(all, i)); p.born -= years; p.pot = p.ovr;
    const rng = new RNG(seed);
    for (let month = 0; month < 24; month++) { developPlayer(s, p, rng); assert.ok(p.pot >= p.ovr); }
  }));
});

test('moving, releasing and re-signing players keeps squads, numbers and line-ups consistent', async () => {
  await fc.assert(fc.property(fc.array(fc.tuple(pick, pick, fc.boolean()), { minLength: 30, maxLength: 30 }), (moves) => {
    const s = fresh(), clubs = clubsOf(s);
    for (const [i, j, free] of moves) {
      const p = at(Object.values(s.players), i), to = at(clubs, j);
      if (p.clubId !== null && !canSpare(s, p)) continue;
      if (free) { if (p.clubId !== null) releasePlayer(s, p.id); } else if (to.id !== p.clubId) {
        const kept = p.number && !squadOf(s, to).some((q) => q.number === p.number) ? p.number : null;
        completeTransfer(s, p.id, to.id, 1e6, 5000, 3);
        if (kept) assert.equal(p.number, kept, 'he keeps his number if nobody has it');
      }
    }
    ok(s);
  }), quick);
});

test('clubs never sell themselves short of a side, and the academy fills any gaps', async () => {
  await fc.assert(fc.property(pick, pick, (i, keep) => {
    const s = fresh(), club = at(clubsOf(s).filter((c) => c.id !== s.manager.clubId), i);
    for (const p of squadOf(s, club)) if (canSpare(s, p)) makeFreeAgent(s, p);
    assert.ok(club.players.length >= 16 && squadOf(s, club).some((p) => p.pos === 'GK'));
    for (const p of squadOf(s, club).slice(keep % 5)) makeFreeAgent(s, p); // everyone's contract runs out
    fillSquads(s, new RNG(i));
    assert.ok(club.players.length >= 18 && squadOf(s, club).filter((p) => p.pos === 'GK').length >= 2);
    ok(s);
  }), quick);
});

test('no club is left short while a free agent good enough for it goes unsigned', async () => {
  await fc.assert(fc.property(pick, pick, (i, j) => {
    const s = fresh(), clubs = clubsOf(s).filter((c) => c.id !== s.manager.clubId);
    // nobody a big club would touch, but good enough for the smaller ones
    for (const c of [at(clubs, i), at(clubs, j), clubs[0]]) for (const p of squadOf(s, c).slice(10)) { makeFreeAgent(s, p); p.ovr = 24 + (p.id % 10); }
    contractExpiry(s);
    const best = Math.max(0, ...s.freeAgents.map((id) => s.players[id].ovr));
    for (const c of clubs) assert.ok(c.players.length >= 21 || best < c.reputation * 0.55, `${c.name} has ${c.players.length}, best free agent ${best}`);
  }), quick);
});

test('borrowed players cannot be sold, released or renewed, and go home in the summer, contract or not', async () => {
  await fc.assert(fc.property(pick, pick, fc.integer({ min: 0, max: 3 }), (i, seed, left) => {
    const s = fresh(), p = at(Object.values(s.players).filter((q) => q.clubId !== s.manager.clubId && canSpare(s, q)), i), owner = p.clubId!;
    s.seed = seed;
    p.contractEnd = s.seasonYear + 1 + left;
    completeTransfer(s, p.id, s.manager.clubId, 0, p.wage, 1, true);
    releasePlayer(s, p.id);
    assert.ok(!offerContract(s, p.id, 1e9, 5).ok);
    const sale = makeOffer(s, p.id, at(clubsOf(s).slice(1), i).id, 1e6, 1000, 3);
    assert.notEqual(settleOffer(s, sale.id), null);
    assert.equal(p.clubId, s.manager.clubId);
    contractExpiry(s);
    assert.equal(p.loanFrom, null);
    assert.notEqual(p.clubId, s.manager.clubId);
    if (left) assert.equal(p.clubId, owner);
    else assert.ok(p.clubId === null || p.contractEnd > s.seasonYear + 1);
  }), quick);
});

test('an offer only goes through while it still stands', async () => {
  await fc.assert(fc.property(pick, pick, fc.boolean(), fc.constantFrom('none', 'moved', 'retired', 'window', 'twice', 'budget'), (i, j, selling, change) => {
    const s = fresh(), me = user(s), other = at(clubsOf(s).filter((c) => c !== me), j);
    const p = at(squadOf(s, selling ? me : other), i), o = makeOffer(s, p.id, selling ? other.id : me.id, 1e6, 1000, 3);
    me.transferBudget = 1e6;
    if (!selling) { assert.notEqual(settleOffer(s, o.id), null, 'not accepted yet'); o.status = 'accepted'; }
    if (change === 'moved') completeTransfer(s, p.id, at(clubsOf(s).filter((c) => c !== me && c !== other), i).id, 0, 1000, 2);
    if (change === 'retired') { makeFreeAgent(s, p); s.freeAgents = s.freeAgents.filter((id) => id !== p.id); delete s.players[p.id]; }
    if (change === 'window') s.transferWindowOpen = false;
    if (change === 'twice') assert.equal(settleOffer(s, o.id), null);
    if (change === 'budget') me.transferBudget = 0;
    const where = p.clubId, wanted = change === 'none' || (change === 'budget' && selling);
    assert.equal(settleOffer(s, o.id) === null, wanted);
    assert.equal(p.clubId, wanted ? o.toClubId : where);
  }), { numRuns: 60 });
});

test('offer ids are unique, across reloads too', () => {
  const s = fresh();
  for (let i = 0; i < 20; i++) makeOffer(i % 2 ? s : structuredClone(s), 1, 2, 0, 0, 1);
  assert.equal(new Set(s.offers.map((o) => o.id)).size, s.offers.length);
  assert.deepEqual(s.offers.map((o) => o.id), s.offers.map((_, i) => i + 1), 'no hidden counter');
});

test('AI clubs turn down bids that would leave them without a goalkeeper', () => {
  const s = fresh(), club = clubsOf(s)[5], [first, ...rest] = squadOf(s, club).filter((p) => p.pos === 'GK');
  for (const p of rest) makeFreeAgent(s, p);
  const o = makeOffer(s, first.id, s.manager.clubId, 1e9, 1e6, 3);
  for (; o.status === 'pending'; s.day++) processOffersAI(s);
  assert.equal(o.status, 'rejected');
});

test('the transfer market is the same every time for the same seed', () => {
  const s = fresh();
  for (const c of clubsOf(s).slice(1)) for (const p of squadOf(s, c).slice(18)) makeFreeAgent(s, p); // short squads look for anyone at all
  const [a, b] = [s, structuredClone(s)];
  weeklyTransfers(a); weeklyTransfers(b);
  assert.ok(a.transfers.length > 0);
  assert.equal(digest(a), digest(b));
});

test('injured players without a club still recover', () => {
  const s = fresh(), p = squadOf(s, clubsOf(s)[3]).find((q) => canSpare(s, q))!;
  p.injury = { type: 'knock', daysLeft: 5, totalDays: 5 };
  makeFreeAgent(s, p);
  for (let day = 0; day < 6; day++) playDay(s);
  assert.equal(p.injury, null);
});

test('two fixtures on one day are both played', () => {
  const s = fresh(), mine = Object.values(s.fixtures).filter((f) => f.homeId === 1 || f.awayId === 1).slice(0, 3);
  for (const f of mine) f.day = 10;
  for (let day = 0; day < 13; day++) playDay(s);
  assert.ok(mine.every((f) => f.played));
});

test('the Copa del Rey fills its bracket however many Supercopa clubs have been relegated', () => {
  for (let down = 0; down <= 4; down++) {
    const s = fresh(), order = clubsOf(s).filter((c) => c.leagueId === 'ESP1').map((c) => c.id), second = clubsOf(s).filter((c) => c.leagueId === 'ESP2');
    s.lastSeasonTables = { ESP1: order }; s.lastCupResults = { ESP_CDR: { winner: order[1], finalist: order[2] } };
    for (let i = 0; i < down; i++) { const c = s.clubs[order[i]]; c.tier = 2; c.leagueId = 'ESP2'; second[i].tier = 1; second[i].leagueId = 'ESP1'; }
    startSeason(s);
    const cup = s.competitions.ESP_CDR, [first, , last32] = cup.stages!;
    assert.equal(new Set(cup.teams).size, cup.teams.length, `${down} relegated`);
    assert.equal(first.entrants!.length / 4 + last32.entrants!.length, 32);
    assert.deepEqual(last32.entrants!.slice(0, 4).sort(), order.slice(0, 4).sort());
  }
});

test('a user in every Spanish competition can finish them all, and offers do not outlive the season, when their player may retire', () => {
  const s = newGame(7, 'FC Barcelona'), end = calendarFor(s).seasonEnd;
  while (s.day < end) playDay(s);
  for (const id of ['ESP1', 'ESP_CDR', 'ESP_SC']) assert.ok(s.competitions[id].winnerId, id);
  makeOffer(s, user(s).players[0], 2, 0, 0, 1);
  assert.equal(playDay(s), 'season');
  assert.ok(s.offers.length && s.offers.every((o) => o.status !== 'pending' && o.status !== 'accepted'));
});

test('saves from before these fixes load into a consistent game', async () => {
  await fc.assert(fc.property(fc.array(fc.tuple(pick, pick), { minLength: 1, maxLength: 40 }), (dents) => {
    const s = fresh();
    s.version = 1;
    for (const [i, n] of dents) { const p = at(Object.values(s.players), i); p.number = n % 30; p.pot = p.ovr - (n % 4); }
    for (let i = 0; i < 6; i++) { makeOffer(s, 1, 2, 0, 0, 1); s.offers[i].id = 1 + (i % 3); }
    migrate(s);
    ok(s);
    makeOffer(s, 1, 2, 0, 0, 1);
    ok(s);
    playDay(s);
    ok(s);
  }), quick);
});

const rowOf = (s: GameState, c: Club) => s.competitions[c.leagueId!].standings!.find((r) => r.clubId === c.id)!;
/** Straight to the summer, leaving the season's games unplayed */
function skipSeason(s: GameState) {
  s.day = calendarFor(s).seasonEnd;
  seasonRollover(s);
}
/** Twelve drawn games and no confidence left: the next board meeting is the last */
function doom(s: GameState) {
  const row = rowOf(s, user(s));
  Object.assign(row, { p: 12, d: 12, pts: 12 });
  user(s).boardConfidence = 0;
  for (let day = 0; !s.manager.unemployed; day++) { assert.ok(day < 8, 'still in the job a week later'); playDay(s); }
}

test('a sacked manager is offered jobs, the old club carries on without them, and any offer can be taken up', async () => {
  await fc.assert(fc.property(pick, pick, (i, j) => {
    const clubs = clubsOf(template).filter((c) => c.tier === 1 && template.competitions[c.leagueId!]);
    const s = createGame(5, at(clubs, i).id, 'Test'), old = user(s);
    const theirs = squadOf(s, old)[0];
    const bid = makeOffer(s, squadOf(s, at(clubs, i + 1))[0].id, old.id, 1e6, 1000, 3);
    const open = { ...bid, id: 999, status: 'accepted' as const, day: s.day + 7 };
    s.offers.push(open);
    doom(s);
    assert.equal(open.status, 'withdrawn');
    assert.ok(s.jobOffers.length === 3 && !s.jobOffers.some((o) => o.clubId === old.id));
    assert.equal(nextUserFixture(s), undefined);
    assert.equal(s.manager.history.at(-1)!.sacked, true);
    releasePlayer(s, theirs.id);
    assert.equal(theirs.clubId, old.id);
    assert.equal(offerContract(s, theirs.id, 1e6, 3).ok, false);
    assert.equal(takeJob(s, old.id), false);
    for (let day = 0; day < 40; day++) playDay(s);
    ok(s);
    const { clubId } = at(s.jobOffers, j);
    assert.equal(takeJob(s, clubId), true);
    assert.equal(takeJob(s, clubId), false);
    assert.equal(s.manager.clubId, clubId);
    assert.ok(nextUserFixture(s));
    for (let day = 0; day < 10; day++) playDay(s);
    ok(s);
  }), { numRuns: 4 });
});

test('a relegated manager plays a whole second-division season, Europe and all, and can come back up', () => {
  for (const nation of ['ENG', 'ESP', 'GER', 'ITA', 'FRA']) {
    const top = `${nation}1`, id = clubsOf(template).find((c) => c.leagueId === top)!.id;
    const s = createGame(5, id, 'Test'), club = user(s), size = clubsOf(s).filter((c) => c.leagueId === top).length;
    rowOf(s, club).deduction = 500;
    s.competitions[`${nation}_${nation === 'ENG' ? 'FAC' : nation === 'ESP' ? 'CDR' : nation === 'GER' ? 'POK' : nation === 'ITA' ? 'CIT' : 'CDF'}`].winnerId = id;
    skipSeason(s);
    const league = s.competitions[`${nation}2`];
    assert.ok(club.tier === 2 && league?.teams.includes(id), `${nation}: relegated into a league`);
    assert.ok(Object.values(s.competitions).some((c) => c.type === 'euro' && c.teams.includes(id)), 'in Europe as cup holders');
    ok(s);
    while (s.day !== calendarFor(s).seasonEnd) playDay(s);
    assert.deepEqual(unfinished(s), []);
    const n = league.teams.length;
    for (const row of league.standings!) assert.equal(row.p, 2 * (n - 1), `${nation}2 games`);
    for (const team of league.teams) {
      const days = Object.values(s.fixtures).filter((f) => f.homeId === team || f.awayId === team).map((f) => f.day).sort((a, b) => a - b);
      days.forEach((d, i) => assert.ok(i === 0 || d - days[i - 1] > 1, `${s.clubs[team].name} play on ${days[i - 1]} and ${d}`));
    }
    rowOf(s, club).deduction = -500;
    const squad = [...club.players], top3 = leagueOrder(league, s.clubs).slice(0, 3);
    assert.equal(top3[0], id);
    seasonRollover(s);
    assert.deepEqual(top3.map((c) => s.clubs[c].leagueId), [top, top, top], 'the top three of the table go up');
    assert.ok((club.tier as number) === 1 && club.leagueId === top && s.competitions[top].teams.includes(id), `${nation}: promoted`);
    assert.ok(!s.competitions[`${nation}2`], 'no second division once back up');
    assert.equal(clubsOf(s).filter((c) => c.leagueId === top).length, size);
    // the board hands over money; nobody signs players behind the manager's back
    assert.ok(club.transferBudget >= 25e6);
    for (const pid of club.players) assert.ok(squad.includes(pid) || s.seasonYear - s.players[pid].born <= 19, `${s.players[pid].name} signed for the user`);
    ok(s);
  }
});

test('saves stuck by a sacking or a relegation get offers or a league on loading', () => {
  const old = (s: GameState) => { delete (s as Partial<GameState>).jobOffers; s.version = 2; return migrate(JSON.parse(JSON.stringify(s))); };
  const sacked = fresh();
  sacked.manager.unemployed = true;
  const a = old(sacked);
  assert.equal(a.jobOffers.length, 3);
  ok(a);
  const down = fresh(), club = user(down);
  rowOf(down, club).deduction = 500;
  skipSeason(down);
  // as the old game left it: relegated, on the first day of the new season, with no league
  for (const id of down.competitions.ENG2.seasonFixtures) delete down.fixtures[id];
  delete down.competitions.ENG2;
  down.fixtures = { ...down.fixtures };
  const b = old(down);
  assert.ok(b.competitions.ENG2.teams.includes(club.id));
  ok(b);
});
