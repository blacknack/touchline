import { useGame, useStore } from '../store';
import { Panel, ClubName } from './common';
import { ordinal } from '../util';
import { leagueOrder } from '../../engine/competitions';

export function JobOffers() {
  const state = useGame();
  const takeJob = useStore((s) => s.takeJob);
  return (
    <Panel title="Job offers" tight>
      {state.jobOffers.map(({ clubId }) => {
        const club = state.clubs[clubId], league = state.competitions[club.leagueId!];
        const played = league.standings!.find((s) => s.clubId === clubId)!.p;
        return (
          <div key={clubId} className="row between wrap" style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)', gap: 8 }}>
            <div>
              <div className="bold"><ClubName club={club} /></div>
              <div className="small muted">{league.name}{played ? ` · ${ordinal(leagueOrder(league, state.clubs).indexOf(clubId) + 1)}` : ''} · expects {club.expectation} · reputation {club.reputation}</div>
            </div>
            <button className="btn primary sm" onClick={() => takeJob(clubId)}>Take the job</button>
          </div>
        );
      })}
    </Panel>
  );
}
