(function(root, factory){
  if(typeof module === 'object' && module.exports)module.exports = factory();
  else root.DailyWaitPriority = factory();
})(typeof globalThis === 'undefined' ? this : globalThis, function(){
  'use strict';
  const minutes = 25;
  const minimumCompletedPlayMs = 60000;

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

  function lineupIds(item){
    if(item?.playerIds?.length)return item.playerIds;
    return [...(item?.t1Ids || item?.team1 || []), ...(item?.t2Ids || item?.team2 || [])];
  }

  // Two distinct starts during a continuous wait indicate a repeat turn.
  // Older published results identify the final lineup by name only.
  function secondStarts({players, completed, active, startedAt, now}){
    const byName = new Map();
    for(const p of players || []){
      if(p?.name && p.id)byName.set(p.name, byName.has(p.name) ? null : String(p.id));
    }
    const starts = new Map();
    const results = (completed || []).filter(m=>{
      const duration = Number(m?.completedAt || m?.endAt) - Number(m?.startedAt || m?.startAt);
      // A mistaken handoff can leave a game lasting only seconds in the official
      // results. It should not signal that four peers received a full turn.
      return !Number.isFinite(duration) || duration >= minimumCompletedPlayMs;
    });
    for(const m of [...results, ...(active || [])]){
      const at = Number(m?.startedAt || m?.startAt);
      if(!Number.isFinite(at) || at <= 0 || at < (startedAt || 0) || at > now || m.cancelledAt)continue;
      let ids = lineupIds(m);
      if(!ids.length)ids = [...(m.t1 || []), ...(m.t2 || [])].map(name=>byName.get(name));
      for(const id of ids.filter(Boolean)){
        const key = String(id);
        const [last, previous] = starts.get(key) || [0, 0];
        if(at > last)starts.set(key, [at, last]);
        else if(at < last && at > previous)starts.set(key, [last, at]);
      }
    }
    return starts;
  }

  function relativeRows(available, context, fairGap){
    const starts = secondStarts(context);
    // Only automatic scheduling supplies the lineups ahead of this new draw.
    // An announced return helps prevent a bypass before it happens, but is
    // never counted as an actual start in an operator notice.
    const pending = new Set((context.next || []).filter(m=>m && !m.cancelledAt && !m.expectedOnly)
      .flatMap(lineupIds).map(String));
    return available.filter(p=>(!p.status || p.status === 'wait') && !p.currentMatchId && !p.projectedActive)
      .map(player=>{
        // A substitution can restore earned minutes. Its time actually on
        // court is not evidence of other people passing an eligible player.
        const from = Math.max(Number(player.waitFrom || player.joinedAt) || 0,
          Number(player.lastStatusAt) || 0, Number(player.joinedAt) || 0, context.startedAt || 0);
        let repeatPeers = 0, queuedRepeats = 0;
        if(from > 0){
          for(const [id, [last,second]] of starts){
            if(id === String(player.id))continue;
            if(second >= from)repeatPeers++;
            else if(last >= from && pending.has(id))queuedRepeats++;
          }
        }
        return {player, repeatPeers, returnsAhead:repeatPeers + queuedRepeats,
          gap:fairGap(player), wait:waitMs(player,context.startedAt,context.now)};
      })
      .filter(row=>row.returnsAhead >= 2 || row.gap >= 1)
      .sort((a,b)=>Number(b.repeatPeers >= 2) - Number(a.repeatPeers >= 2) ||
        b.repeatPeers - a.repeatPeers || b.returnsAhead - a.returnsAhead ||
        b.gap - a.gap || b.wait - a.wait ||
        String(a.player.id).localeCompare(String(b.player.id),'ko'));
  }

  function relativePlayers(available, context, fairGap){
    return relativeRows(available, context, fairGap).map(row=>row.player);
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

  function notice({players, completed, active, next, reservations, teamMode, startedAt, now, lineupChanges}){
    if(lineupChanges?.length){
      players=(players || []).map(player=>({...player}));
      restorePublishedWait(players, [], lineupChanges, startedAt);
    }
    const assigned = new Set();
    for(const item of [...(active || []), ...(next || []), ...(reservations || [])]){
      if(!item)continue;
      for(const id of lineupIds(item))assigned.add(String(id));
    }
    const available = (players || []).filter(p=>p?.id && p.status === 'wait' && !p.currentMatchId &&
      !p.registrationCancelled && (!teamMode || p.team) && !assigned.has(String(p.id)));
    const gap = p=>{
      const actual = Number(p.games || 0) + Number(p.status === 'playing' || !!p.currentMatchId);
      return Number(p.fairExpected ?? actual) - actual;
    };
    const gaps = (players || []).filter(p=>!p.registrationCancelled && (!teamMode || p.team) &&
      (p.status === 'wait' || p.status === 'playing')).map(gap).sort((a,b)=>a-b);
    const middle = Math.floor(gaps.length / 2);
    const medianGap = gaps.length ? (gaps[middle] + gaps[Math.floor((gaps.length-1)/2)]) / 2 : 0;
    const relative = relativeRows(available, {players,completed,active,startedAt,now}, gap)
      .filter(row=>row.repeatPeers >= 2 || row.gap - medianGap >= 1);
    const overdue = overduePlayers(available, startedAt, now, gap);
    if(relative.length){
      const otherCount = overdue.filter(p=>!relative.some(row=>row.player === p)).length;
      const rows = relative.map(({player,repeatPeers})=>{
        const reason = repeatPeers >= 2 ? `다른 ${repeatPeers}명 두 번 이상 입장` : '기대 출전보다 1경기 이상 부족';
        return `${player.name} · 대기 ${waitMinutes(player,startedAt,now)}분 · ${reason}`;
      });
      if(otherCount)rows.push(`그 밖에 ${minutes}분 이상 대기 ${otherCount}명`);
      return {title:'우선 편성 · 출전 차례가 밀린 선수',detail:rows.join('\n'),
        hint:'다음 자동 편성에서 이 선수가 들어갈 수 있는 조합을 먼저 찾습니다.'};
    }
    if(!overdue.length)return null;
    if(overdue.length >= 4)return {
      title:`${minutes}분 이상 함께 대기 · ${overdue.length}명`,
      detail:`가장 오래 기다린 선수 · ${overdue[0].name} ${waitMinutes(overdue[0], startedAt, now)}분`,
      hint:'선수가 다음 대진에 편성되면 이 집계에서 빠집니다.'
    };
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

  // Four pending partner requests for two empty courts. Only change the
  // first compatible opponent if it would leave the other two pairs stranded.
  function partnerOrder(pairs, compatible){
    if(pairs.length !== 4 || new Set(pairs.flatMap(row=>row.team1).map(String)).size !== 8)return pairs;
    const [first, ...others] = pairs;
    for(const opponent of others){
      const rest = others.filter(row=>row !== opponent);
      if(compatible(first, opponent) && compatible(...rest))return [first, opponent, ...rest];
    }
    return pairs;
  }

  // Compare 35 unordered partitions of the same eight selected players.
  // A legal alternative must improve the worst adjusted gap without losing
  // close games or increasing raw/adjusted totals, exceptions or total cost.
  function closerCourts(players, original, build){
    if(players.length!==8 || new Set(players.map(p=>p.id)).size!==8)return null;
    const metrics=(a,b)=>[
      Math.max(a.adjustedDiff,b.adjustedDiff),a.adjustedDiff+b.adjustedDiff,
      Math.max(a.rawDiff,b.rawDiff),a.rawDiff+b.rawDiff,
      Number(a.adjustedDiff>0.2)+Number(b.adjustedDiff>0.2),
      Number(a.adjustedDiff>1.5)+Number(b.adjustedDiff>1.5),
      Number(a.flexible)+Number(b.flexible),Math.round(a.score)+Math.round(b.score)
    ];
    const base=metrics(...original);
    if(base[0]<=0.2)return null;
    const layouts=([a,b,c,d])=>[build([a,b],[c,d]),build([a,c],[b,d]),build([a,d],[b,c])].filter(Boolean);
    let best=null, rank=base;
    for(let i=1;i<6;i++)for(let j=i+1;j<7;j++)for(let k=j+1;k<8;k++){
      const group=[players[0],players[i],players[j],players[k]];
      const first=layouts(group);
      if(!first.length)continue;
      const second=layouts(players.filter(p=>!group.includes(p)));
      for(const a of first)for(const b of second){
        const row=metrics(a,b);
        if(row[0]>=base[0] || !row.every((v,index)=>v<=base[index]+1e-9))continue;
        const index=row.findIndex((v,n)=>Math.abs(v-rank[n])>1e-9);
        if(index>=0&&row[index]<rank[index]){
          best=[a.value,b.value];
          rank=row;
        }
      }
    }
    return best;
  }

  return {minutes, waitMs, waitMinutes, recordCourtEntry, exchangeCourtWait, restorePublishedWait, relativePlayers, overduePlayers, possiblePeers, notice, partnerOrder, closerCourts};
});
