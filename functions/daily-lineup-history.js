(function(root, factory){
  if(typeof module === 'object' && module.exports)module.exports = factory();
  else root.DailyLineupHistory = factory();
})(typeof globalThis === 'undefined' ? this : globalThis, function(){
  'use strict';
  const limit = 80;
  const clock = new Intl.DateTimeFormat('ko-KR', {hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
  function entries(value){
    return Array.isArray(value) ? value.slice(-limit).filter(row=>row && typeof row === 'object') : [];
  }
  function append(rows, at, stage, item, queueIndex, outgoing, incoming, automatic, findPlayer, previousIds, outWaitMs){
    if(!item || !outgoing?.id || !incoming?.id || outgoing.id === incoming.id)return entries(rows);
    const row = {
      at, stage, automatic:!!automatic,
      outId:String(outgoing.id), outName:String(outgoing.name || '선수'),
      inId:String(incoming.id), inName:String(incoming.name || '선수')
    };
    const after = [...(item.t1Ids || item.team1 || []), ...(item.t2Ids || item.team2 || [])];
    if(after.length === 4){
      const before = previousIds || after.map(id=>id === incoming.id ? outgoing.id : id);
      const nameOf = id=>String(findPlayer(id)?.name || '선수');
      row.before = before.map(nameOf);
      row.after = after.map(nameOf);
    }
    if(stage === 'active'){
      const inWaitMs = item.entryWaitMsById?.[incoming.id];
      if(Number.isFinite(inWaitMs))row.inWaitMs = inWaitMs;
      if(Number.isFinite(outWaitMs))row.outWaitMs = outWaitMs;
      row.matchId = String(item.id);
      row.seq = Number(item.seq) || 0;
      row.court = Number(item.court) || 0;
    }else{
      row.queueId = String(item.queueId || item.id);
      row.queueIndex = queueIndex;
      if(Number(item.targetCourt) > 0)row.court = Number(item.targetCourt);
    }
    return [...entries(rows), row].slice(-limit);
  }

  function lineup(item){
    return [...(item?.t1Ids || item?.team1 || []), ...(item?.t2Ids || item?.team2 || [])];
  }
  function sameSides(a,b){
    const sides = item=>{
      const ids=lineup(item);
      return [ids.slice(0,2).sort(),ids.slice(2,4).sort()].map(pair=>JSON.stringify(pair)).sort();
    };
    return JSON.stringify(sides(a)) === JSON.stringify(sides(b));
  }
  function appendRedraw(rows, at, oldItem, oldIndex, replacement, newIndex, reason, findPlayer){
    const prior = lineup(oldItem);
    if(prior.length !== 4 || (replacement && sameSides(oldItem,replacement)))return rows;
    const nameOf = id=>String(findPlayer(id)?.name || '선수');
    const row = {stage:'next',kind:'redraw',automatic:true,at,reason,
      queueId:String(oldItem.queueId || oldItem.id),queueIndex:oldIndex,before:prior.map(nameOf)};
    if(Number(oldItem.targetCourt)>0)row.court=Number(oldItem.targetCourt);
    if(replacement){
      row.newQueueId=String(replacement.queueId || replacement.id);
      row.newQueueIndex=newIndex;
      row.after=lineup(replacement).map(nameOf);
    }
    return [...entries(rows),row].slice(-limit);
  }
  // A later save/render may enforce the ordinary quota again. Keep only the overflow explicitly
  // retained by this redraw, until the operator reduces the quota or the queue advances.
  function markRetainedOverflow(kept,target){
    if(!(target>0))return;
    let automatic=0;
    for(const item of kept){
      if(!item.manualComposed && ++automatic>target)item.redrawKeptAtTarget=target;
    }
  }
  function recordRebuild(rows, at, before, kept, next, reason, findPlayer, justStarted=[]){
    const key = item=>String(item.queueId || item.id);
    const keptIds=new Set(kept.map(key)), oldIds=new Set(before.map(key));
    for(const [i,prior] of before.entries()){
      if(keptIds.has(key(prior)) || [...next,...justStarted].some(item=>sameSides(prior,item)))continue;
      const updated=next[i];
      // An already announced lineup may move forward when another is released.
      // Show its new rank only when a newly created lineup actually occupies this slot.
      const replaced=updated && !oldIds.has(key(updated)) && !before.some(item=>sameSides(item,updated));
      rows=appendRedraw(rows,at,prior,i+1,replaced?updated:null,i+1,reason,findPlayer);
    }
    return rows;
  }
  function html(rows, escapeText, open){
    const changes = entries(rows);
    if(!changes.length)return '';
    const lines = changes.reverse().map(row=>{
      const time = Number.isFinite(row.at) && row.at>0 && row.at<=8.64e15 ? clock.format(row.at) : '시각 미상';
      const place = row.stage === 'active' ? row.court+'코트 · '+row.seq+'번째 경기'
        : '다음 대진 '+row.queueIndex+'순위'+(row.court?' · 예정 '+row.court+'코트':'');
      const sides = names=>names.slice(0,2).map(escapeText).join('·')+' vs '+names.slice(2).map(escapeText).join('·');
      if(row.kind === 'redraw'){
        if(!Array.isArray(row.before) || row.before.length!==4)return '';
        const cause = {arrival:'참가자 추가',rotation:'코트 순환',priority:'출전 우선 배정',unavailable:'선수 참가 상태 변경'}[row.reason] || '참가 상황 변경';
        const after = Array.isArray(row.after) && row.after.length===4 ? '<small>새 '+escapeText(String(row.newQueueIndex))+'순위 '+sides(row.after)+'</small>' : '';
        return '<li><small>'+escapeText(time)+' · '+escapeText(place)+'</small><span>'+cause+'로 '+(after?'대진 재편성':'기존 대진 해제')+
          '</span><small>기존 대진 '+sides(row.before)+'</small>'+after+'</li>';
      }
      const lineups = Array.isArray(row.before) && row.before.length===4 && Array.isArray(row.after) && row.after.length===4
        ? '<small>변경 전 '+sides(row.before)+'</small><small>변경 후 '+sides(row.after)+'</small>' : '';
      return '<li><small>'+escapeText(time)+' · '+escapeText(place)+' · '+(row.automatic?'자동 보충':'운영진 교체')+'</small><span>'
        +escapeText(row.outName)+' → '+escapeText(row.inName)+'</span>'+lineups+'</li>';
    }).join('');
    const label=changes.some(row=>row.kind==='redraw')?'선수 교체·대진 재편성 기록':'선수 교체 기록';
    return '<details data-lineup-history'+(open?' open':'')+'><summary>'+label+' '+changes.length+'건</summary><ol>'+lines+'</ol></details>';
  }
  // Legacy administrators replace /session. Keep the durable ledger in its own server-written child.
  function transactionSession(root){
    if(root.lineupHistory?.version !== 1)return root.session;
    const event = {...root.session.event};
    event.lineupChanges = entries(root.lineupHistory.rows);
    return {...root.session, event};
  }
  function commitSession(root, session){
    const rows = session.event?.lineupChanges;
    if(rows?.length || root.lineupHistory?.version === 1){
      root.lineupHistory = {version:1, ...(rows?.length ? {rows:entries(rows)} : {})};
      delete session.event.lineupChanges;
    }
    root.session = session;
  }

  // An unpublished administrator session has no server stream. Its log travels with its saved players and matches.
  let localRows = [];
  const local = {
    get:()=>entries(localRows),
    restore(value){localRows = entries(value);},
    sync(value){
      const rows = entries(value);
      if(JSON.stringify(rows) === JSON.stringify(localRows))return false;
      localRows = rows;
      return true;
    },
    record(...args){localRows = append(localRows, ...args);},
    rebuild(...args){localRows = recordRebuild(localRows,...args);}
  };
  return {append, appendRedraw, markRetainedOverflow, recordRebuild, html, local, transactionSession, commitSession};
});
