import { create } from 'zustand';
import { get as idbGet, set as idbSet, del as idbDel, keys as idbKeys } from 'idb-keyval';
import { GameState, Fixture, Tactic, Lineup, MatchResult } from '../engine/types';
import { createGame, migrate } from '../engine/game';
import { advanceDay, finishDay, applyResult, buildMatchOptions, StopReason, nextUserFixture } from '../engine/sim';
import { MatchSim } from '../engine/match/engine';
import { repairLineup } from '../engine/tactics';
import { makeOffer, settleOffer, releasePlayer, offerContract } from '../engine/transfers';
import { addNews } from '../engine/season';
import { takeJob } from '../engine/jobs';
import { managedClubId } from '../engine/squads';

export type Screen = 'start' | 'home' | 'squad' | 'tactics' | 'fixtures' | 'competitions' | 'transfers' | 'finances' | 'club' | 'stats' | 'history' | 'match' | 'player' | 'inbox';

export interface SaveMeta { slot: string; manager: string; club: string; season: string; day: number; savedAt: number; }

interface Store {
  state: GameState | null;
  screen: Screen;
  prevScreen: Screen;
  selectedPlayer: number | null;
  selectedClub: number | null;
  selectedComp: string | null;
  selectedFixture: number | null;
  advancing: boolean;
  sim: MatchSim | null;
  matchPhase: 'pre' | 'live' | 'post';
  lastResult: MatchResult | null;
  tick: number;
  saveSlot: string;
  toast: string | null;
  storageOk: boolean | null;
  saveModal: boolean;
  // actions
  newGame: (seed: number, clubId: number, manager: string) => void;
  setScreen: (s: Screen) => void;
  openPlayer: (id: number) => void;
  openClub: (id: number) => void;
  openComp: (id: string) => void;
  openFixture: (id: number) => void;
  back: () => void;
  continueDays: (opts?: { untilMatch?: boolean; days?: number }) => Promise<void>;
  startMatch: (auto?: boolean) => void;
  endMatch: () => void;
  finishMatchDay: () => void;
  save: (slot?: string) => Promise<void>;
  load: (slot: string) => Promise<boolean>;
  listSaves: () => Promise<SaveMeta[]>;
  deleteSave: (slot: string) => Promise<void>;
  takeJob: (clubId: number) => void;
  setLineup: (lineup: Lineup) => void;
  setTactic: (t: Tactic) => void;
  bid: (playerId: number, fee: number, wage: number, years: number, loan?: boolean) => void;
  settleOffer: (offerId: number) => void;
  rejectOffer: (offerId: number) => void;
  release: (playerId: number) => void;
  renew: (playerId: number, wage: number, years: number) => { ok: boolean; msg: string };
  toggleList: (playerId: number) => void;
  toggleShortlist: (playerId: number) => void;
  setTraining: (t: GameState['clubs'][number]['training']) => void;
  markRead: (id: number) => void;
  showToast: (t: string) => void;
  probeStorage: () => Promise<boolean>;
  exportSave: () => string | null;
  importSave: (json: string) => Promise<boolean>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const useStore = create<Store>((set, get) => {
  /** Change the game, if one is loaded, and have the screens redraw */
  const change = (fn: (state: GameState) => void) => { const { state } = get(); if (state) { fn(state); set({ tick: Date.now() }); } };
  const mine = (state: GameState) => state.clubs[state.manager.clubId];
  /** A change only the manager of a club can make */
  const manage = (fn: (state: GameState) => void) => change((state) => { if (managedClubId(state)) fn(state); });
  const open = (state: GameState): Partial<Store> => ({ state, screen: state.pendingUserFixture !== null ? 'match' : 'home', matchPhase: 'pre', sim: null, selectedClub: state.manager.clubId, selectedComp: mine(state).leagueId, tick: Date.now() });
  return {
  state: null, screen: 'start', prevScreen: 'home', selectedPlayer: null, selectedClub: null, selectedComp: null, selectedFixture: null,
  advancing: false, sim: null, matchPhase: 'pre', lastResult: null, tick: 0, saveSlot: 'slot1', toast: null, storageOk: null, saveModal: false,

  newGame: (seed, clubId, manager) => {
    const state = createGame(seed, clubId, manager);
    set({ state, screen: 'home', selectedClub: clubId, selectedComp: state.clubs[clubId].leagueId, tick: Date.now() });
    void get().save();
  },
  setScreen: (s) => set((st) => ({ prevScreen: st.screen === s ? st.prevScreen : st.screen, screen: s })),
  openPlayer: (id) => set((st) => ({ selectedPlayer: id, prevScreen: st.screen, screen: 'player' })),
  openClub: (id) => set((st) => ({ selectedClub: id, prevScreen: st.screen, screen: 'club' })),
  openComp: (id) => set((st) => ({ selectedComp: id, prevScreen: st.screen, screen: 'competitions' })),
  openFixture: (id) => set((st) => ({ selectedFixture: id, prevScreen: st.screen, screen: 'fixtures' })),
  back: () => set((st) => ({ screen: st.prevScreen === 'player' || st.prevScreen === 'start' ? 'home' : st.prevScreen })),

  continueDays: async (opts = {}) => {
    const { state } = get();
    if (!state || get().advancing) return;
    set({ advancing: true });
    let stop: StopReason = null;
    let days = 0, drawn = performance.now();
    const maxDays = opts.days ?? 400;
    await sleep(10);
    try {
    while (days < maxDays) {
      stop = advanceDay(state);
      days++;
      if (stop === 'match') { set({ screen: 'match', matchPhase: 'pre', sim: null, lastResult: null }); break; }
      if (stop === 'season') { set({ screen: 'home' }); break; }
      if (stop === 'sacked') { set({ screen: 'home' }); break; }
      if (stop === 'inbox' || stop === 'offer') { if (!opts.untilMatch) { set({ screen: 'home' }); break; } }
      if (performance.now() - drawn > 50) { set({ tick: Date.now() }); await sleep(0); drawn = performance.now(); }
    }
    } catch (e) { console.error(e); get().showToast('Simulation error: ' + (e as Error).message); }
    set({ advancing: false, tick: Date.now() });
    if (stop !== 'match') void get().save();
  },

  startMatch: (auto) => {
    const { state } = get();
    if (!state || state.pendingUserFixture === null) return;
    const f = state.fixtures[state.pendingUserFixture];
    const club = state.clubs[state.manager.clubId];
    club.lineup = repairLineup(club, state.players, f.compId);
    const userSide = f.homeId === club.id ? 'H' : 'A';
    const opts = buildMatchOptions(state, f, userSide, club.lineup, club.tactic);
    opts.autoSubs = auto ?? state.options.autoSubs;
    const sim = new MatchSim(state.players, state.clubs[f.homeId], state.clubs[f.awayId], f, opts);
    set({ sim, matchPhase: 'live', tick: Date.now() });
  },
  endMatch: () => {
    const { state, sim } = get();
    if (!state || !sim) return;
    const f = sim.fixture;
    while (!sim.finished) sim.step();
    const r = sim.result();
    applyResult(state, f, r);
    state.lastMatchResult = f.id;
    set({ matchPhase: 'post', lastResult: r, tick: Date.now() });
  },
  finishMatchDay: () => {
    const { state } = get();
    if (!state) return;
    finishDay(state);
    set({ sim: null, matchPhase: 'pre', screen: 'home', tick: Date.now() });
    void get().save();
  },

  save: async (slot) => {
    const { state } = get();
    if (!state) return;
    const s = slot ?? get().saveSlot;
    try {
      const club = mine(state);
      const meta: SaveMeta = { slot: s, manager: state.manager.name, club: managedClubId(state) ? club.name : 'Between jobs', season: `${state.seasonYear}/${String(state.seasonYear + 1).slice(2)}`, day: state.day, savedAt: Date.now() };
      await idbSet(`tm:${s}`, state);
      await idbSet(`tm:${s}:meta`, meta);
      set({ saveSlot: s });
    } catch (e) { console.warn('save failed', e); get().showToast('Save failed (storage unavailable)'); }
  },
  load: async (slot) => {
    try {
      const state = (await idbGet(`tm:${slot}`)) as GameState | undefined;
      if (!state) return false;
      set({ ...open(migrate(state)), saveSlot: slot });
      return true;
    } catch { return false; }
  },
  listSaves: async () => {
    try {
      const ks = (await idbKeys()) as string[];
      const metas: SaveMeta[] = [];
      for (const k of ks) if (typeof k === 'string' && k.endsWith(':meta')) { const m = (await idbGet(k)) as SaveMeta; if (m) metas.push(m); }
      return metas.sort((a, b) => b.savedAt - a.savedAt);
    } catch { return []; }
  },
  deleteSave: async (slot) => { try { await idbDel(`tm:${slot}`); await idbDel(`tm:${slot}:meta`); } catch { /* ignore */ } },

  takeJob: (clubId) => change((state) => {
    if (!takeJob(state, clubId)) return;
    set({ selectedClub: clubId, selectedComp: state.clubs[clubId].leagueId, screen: 'home' });
    void get().save();
  }),

  setLineup: (lineup) => manage((state) => { mine(state).lineup = lineup; }),
  setTactic: (t) => manage((state) => {
    mine(state).tactic = t;
    const { sim, matchPhase } = get();
    if (sim && matchPhase === 'live') sim.setTactic(sim.fixture.homeId === state.manager.clubId ? 'H' : 'A', t);
  }),
  bid: (playerId, fee, wage, years, loan) => manage((state) => {
    const p = state.players[playerId];
    makeOffer(state, playerId, state.manager.clubId, fee, wage, years, loan);
    get().showToast(p.clubId === null ? 'Contract offer made' : `Bid submitted to ${state.clubs[p.clubId].name}`);
  }),
  settleOffer: (offerId) => manage((state) => {
    const o = state.offers.find((x) => x.id === offerId);
    const problem = settleOffer(state, offerId);
    if (problem) get().showToast(problem);
    else { if (o!.isUserBid) get().showToast(`${state.players[o!.playerId].name} has joined the club!`); void get().save(); }
  }),
  rejectOffer: (offerId) => manage((state) => { const o = state.offers.find((x) => x.id === offerId); if (o) o.status = o.isUserSale ? 'rejected' : 'withdrawn'; }),
  release: (playerId) => manage((state) => {
    const { name } = state.players[playerId];
    releasePlayer(state, playerId);
    addNews(state, { category: 'contract', title: `${name} released`, body: `${name} has been released from his contract.` });
  }),
  renew: (playerId, wage, years) => { let r = { ok: false, msg: '' }; manage((state) => { r = offerContract(state, playerId, wage, years); }); return r; },
  toggleList: (playerId) => manage((state) => { const p = state.players[playerId]; p.transferListed = !p.transferListed; }),
  toggleShortlist: (playerId) => change((state) => { const i = state.shortlist.indexOf(playerId); if (i >= 0) state.shortlist.splice(i, 1); else state.shortlist.push(playerId); }),
  setTraining: (t) => manage((state) => { mine(state).training = t; }),
  markRead: (id) => change((state) => { const n = state.news.find((x) => x.id === id); if (n) n.read = true; }),
  showToast: (t) => { set({ toast: t }); setTimeout(() => set((s) => (s.toast === t ? { toast: null } : {})), 2600); },
  probeStorage: async () => {
    try { await idbSet('tm:probe', Date.now()); const v = await idbGet('tm:probe'); const ok = v !== undefined; set({ storageOk: ok }); return ok; }
    catch { set({ storageOk: false }); return false; }
  },
  exportSave: () => { const { state } = get(); if (!state) return null; return JSON.stringify(state); },
  importSave: async (json) => {
    try {
      const state = JSON.parse(json) as GameState;
      if (!state || !state.clubs || !state.manager) return false;
      set(open(migrate(state)));
      await get().save();
      return true;
    } catch { return false; }
  },
  };
});

export function useGame(): GameState {
  const s = useStore((st) => st.state);
  useStore((st) => st.tick);
  if (!s) throw new Error('no game');
  return s;
}
export const nextFixtureFor = (state: GameState): Fixture | undefined => nextUserFixture(state);
