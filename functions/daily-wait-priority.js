(function(root, factory){
  if(typeof module === 'object' && module.exports)module.exports = factory();
  else root.DailyWaitPriority = factory();
})(typeof globalThis === 'undefined' ? this : globalThis, function(){
  'use strict';
  const minutes = 25;

  function waitMs(player, operationStartedAt, now){
    const from = Number(player?.waitFrom || player?.joinedAt);
    if(!Number.isFinite(from) || from <= 0)return 0;
    const start = Math.max(from, Number(operationStartedAt) || 0);
    return Number.isFinite(now) ? Math.max(0, now - start) : 0;
  }

  function waitMinutes(player, operationStartedAt, now){
    return Math.floor(waitMs(player, operationStartedAt, now) / 60000);
  }

  // Freeze each player’s own wait before marking the lineup as playing. An
  // imported match already in progress has no observed waiting interval.
  function recordCourtEntry(match, players, operationStartedAt){
    match.entryWaitMsById = Object.fromEntries(players.filter(Boolean).map(player=>[
      player.id, !match.transitionStarted && player.status === 'wait' && !player.currentMatchId
        ? waitMs(player, operationStartedAt, match.startedAt) : 0
    ]));
  }

  function previousWait(match, player, operationStartedAt){
    const saved = match.entryWaitMsById?.[player?.id];
    if(Number.isFinite(saved) && saved >= 0)return saved;
    // Older in-progress matches can still have the original handoff snapshot.
    const original = match.autoHandoffPlayerStates?.find(p=>p.id===player?.id);
    if(original)return waitMs(original, operationStartedAt, match.startedAt);
    if(!player || !match.startedAt || match.transitionStarted || player.lastStatusAt > match.startedAt)return 0;
    return waitMs(player, operationStartedAt, match.startedAt);
  }

  function exchangeCourtWait(match, other, outgoing, incoming, operationStartedAt, now, recorded){
    if(!outgoing || !incoming)return {outWaitMs:0, inWaitMs:0};
    // Old server receipts put the outgoing player at the end of the line.
    // Replay their actual waitFrom when an administrator reopens an old session.
    const outWaitMs = Number.isFinite(recorded?.outWaitMs) ? recorded.outWaitMs
      : recorded?.mode === 'sub' ? 0 : previousWait(match, outgoing, operationStartedAt);
    const inWaitMs = Number.isFinite(recorded?.inWaitMs) ? recorded.inWaitMs
      : other ? previousWait(other, incoming, operationStartedAt) : waitMs(incoming, operationStartedAt, now);
    match.entryWaitMsById = {...match.entryWaitMsById, [incoming.id]:inWaitMs};
    delete match.entryWaitMsById[outgoing.id];
    if(other){
      other.entryWaitMsById = {...other.entryWaitMsById, [outgoing.id]:outWaitMs};
      delete other.entryWaitMsById[incoming.id];
    }
    return {outWaitMs, inWaitMs};
  }

  // A v812 administrator replayed the substitution, then republished the
  // cleared waiting timestamp and active roster without their entry credits.
  function restorePublishedWait(players, active, rows, startedAt){
    if(!Array.isArray(rows) || !rows.length)return;
    const byId = new Map(players.map(p=>[String(p.id),p]));
    const matches = new Map(active.map(m=>[String(m.id),m]));
    for(let i=rows.length-1;i>=0;i--){
      const row=rows[i];
      if(row?.stage!=='active' || !Number.isFinite(row.at) || row.at < (startedAt || 0))continue;
      const out=byId.get(row.outId);
      if(Number.isFinite(row.outWaitMs) && row.outWaitMs > 0 && row.outWaitMs <= row.at &&
        out?.status==='wait' && !out.currentMatchId && out.lastStatusAt===row.at && out.waitFrom===row.at){
        out.waitFrom=row.at-row.outWaitMs;
      }
      const match=matches.get(row.matchId), incoming=byId.get(row.inId);
      if(!Number.isFinite(row.inWaitMs) || row.inWaitMs < 0 || row.inWaitMs > row.at ||
        !match || match.startedAt > row.at || incoming?.status!=='playing' ||
        String(incoming.currentMatchId)!==row.matchId || !match.playerIds?.includes(row.inId) ||
        Number.isFinite(match.entryWaitMsById?.[row.inId]))continue;
      match.entryWaitMsById={...match.entryWaitMsById,[row.inId]:row.inWaitMs};
    }
  }

  function overduePlayers(available, operationStartedAt, now, fairGap){
    return available
      .map(player=>({player, wait:waitMinutes(player, operationStartedAt, now)}))
      .filter(row=>row.wait >= minutes)
      .sort((a,b)=>b.wait-a.wait || fairGap(b.player)-fairGap(a.player)
        || String(a.player.id).localeCompare(String(b.player.id), 'ko'))
      .map(row=>row.player);
  }

  function possiblePeers(player, available, level, side, maxPartnerGap, maxTeamDiff){
    const targetLevel = level(player), targetSide = side(player);
    // From |(a+b)-(c+d)| <= maxTeamDiff and both partner-gap limits,
    // either opponent's level differs from a by at most maxPartnerGap + maxTeamDiff/2.
    const peers = available.filter(other=>other.id !== player.id &&
      Math.abs(level(other)-targetLevel) <= maxPartnerGap + maxTeamDiff/2 + 1e-9);
    if(peers.length < 3 || !peers.some(other=>side(other) === targetSide &&
      Math.abs(level(other)-targetLevel) <= maxPartnerGap + 1e-9))return [];
    if(targetSide && peers.filter(other=>side(other) !== targetSide).length < 2)return [];
    return peers;
  }

  function notice({players, active, next, reservations, teamMode, startedAt, now, lineupChanges}){
    if(lineupChanges?.length){
      players=(players || []).map(player=>({...player}));
      restorePublishedWait(players, [], lineupChanges, startedAt);
    }
    const assigned = new Set();
    for(const item of [...(active || []), ...(next || []), ...(reservations || [])]){
      if(!item)continue;
      const ids = item.playerIds?.length ? item.playerIds :
        [...(item.t1Ids || item.team1 || []), ...(item.t2Ids || item.team2 || [])];
      for(const id of ids)assigned.add(String(id));
    }
    const available = (players || []).filter(p=>p?.id && p.status === 'wait' && !p.currentMatchId &&
      !p.registrationCancelled && (!teamMode || p.team) && !assigned.has(String(p.id)));
    const overdue = overduePlayers(available, startedAt, now, p=>Number(p.fairExpected ?? p.games ?? 0) - Number(p.games || 0));
    if(!overdue.length)return null;
    const rows = overdue.map(p=>
      `${p.name} · 완료 ${Number(p.games) || 0}게임 · 대기 ${waitMinutes(p, startedAt, now)}분`);
    return {
      title:`미편성 선수 · 누적 대기 ${minutes}분 이상`,
      detail:rows.join('\n'),
      hint:available.length < 4
        ? `현재 미편성 후보 ${available.length}명입니다. 4명이 모이면 가능한 조합을 먼저 찾습니다.`
        : '다음 자동 편성에서 가능한 조합을 먼저 찾습니다.'
    };
  }

  return {minutes, waitMs, waitMinutes, recordCourtEntry, exchangeCourtWait, restorePublishedWait, overduePlayers, possiblePeers, notice};
});
