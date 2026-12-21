(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.KokMatchCourtRecommendation=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';

  const WARMUP_MS=45*60*1000;

  function names(row,side){
    const raw=side===1?(row?.team1||row?.t1||[]):(row?.team2||row?.t2||[]);
    return raw.map(value=>String(value||'').trim()).filter(Boolean);
  }
  function matchPlayers(row){return [...names(row,1),...names(row,2)];}
  function pairKey(a,b){return [a,b].sort((x,y)=>x.localeCompare(y,'ko')).join('|');}
  function addCount(map,key){if(key)map.set(key,(map.get(key)||0)+1);}
  function duplicateCount(map){return [...map.values()].reduce((sum,count)=>sum+Math.max(0,count-1),0);}

  function evaluate(input){
    const courts=Math.max(1,Math.min(12,parseInt(input?.courts,10)||1));
    const pool=Math.max(0,parseInt(input?.pool,10)||0);
    const completed=(Array.isArray(input?.completed)?input.completed:[]).filter(Boolean);
    const active=(Array.isArray(input?.active)?input.active:[]).filter(Boolean);
    const startedAt=Math.max(0,Number(input?.startedAt||0));
    const now=Math.max(0,Number(input?.now||Date.now()));
    if(courts<=1||pool<4||!active.length)return null;

    // 초반의 빠른 회전은 현장 선호다. 최소 3회전 또는 45분 뒤부터만 피로를 제안한다.
    const matured=completed.length>=courts*3||(startedAt>0&&now-startedAt>=WARMUP_MS);
    if(!matured)return null;

    const recent=completed.slice(-Math.max(6,courts*3));
    const lastWave=completed.slice(-courts);
    const lastPlayers=new Set(lastWave.flatMap(matchPlayers));
    const activePlayers=new Set(active.flatMap(matchPlayers));
    const consecutive=[...activePlayers].filter(name=>lastPlayers.has(name)).length;

    const partnerCounts=new Map();
    const opponentCounts=new Map();
    [...recent,...active].forEach(row=>{
      const first=names(row,1),second=names(row,2);
      if(first.length===2)addCount(partnerCounts,pairKey(first[0],first[1]));
      if(second.length===2)addCount(partnerCounts,pairKey(second[0],second[1]));
      first.forEach(a=>second.forEach(b=>addCount(opponentCounts,pairKey(a,b))));
    });
    const partnerRepeats=duplicateCount(partnerCounts);
    const opponentRepeats=duplicateCount(opponentCounts);
    const rotationSpare=pool-courts*4;
    const rotationPressure=rotationSpare<4;
    const repeated=partnerRepeats>=2||opponentRepeats>=4;

    // 교대 인원이 부족하고 실제 연속·반복이 나타날 때만 권장한다. 한 코트 줄여
    // 교대 4명 이상이 확보되면 과거 반복 기록이 남아 있어도 추가 축소하지 않는다.
    if(!rotationPressure||!(consecutive>0||repeated||rotationSpare<=1))return null;

    const reasons=[];
    if(rotationPressure)reasons.push(`교대 ${Math.max(0,rotationSpare)}명`);
    if(consecutive)reasons.push(`연속 출전 ${consecutive}명`);
    if(partnerRepeats)reasons.push(`파트너 반복 ${partnerRepeats}건`);
    if(opponentRepeats)reasons.push(`상대 반복 ${opponentRepeats}건`);
    return {
      current:courts,
      target:courts-1,
      pool,
      consecutive,
      partnerRepeats,
      opponentRepeats,
      rotationSpare,
      title:`${courts-1}코트 운영 권장`,
      desc:`${pool}명 · ${reasons.slice(0,3).join(' · ')}. 휴식과 대진 다양성을 위해 한 코트 줄여 보세요.`
    };
  }

  // Rank only. The original picker and server still validate the user's final choice.
  function substitutes(session,match,outId,candidates,now=Date.now()){
    const quality=globalThis.KokMatchQuality, event=session?.event;
    if(!quality||!event||!match||event.paused||match.done||match.completedAt||match.cancelledAt)return [];
    const ids=row=>{
      const sides=[...(row?.t1Ids||row?.team1||[]),...(row?.t2Ids||row?.team2||[])];
      return (sides.length?sides:row?.playerIds||[]).map(String);
    };
    const lineup=ids(match),out=lineup.indexOf(String(outId));
    if(out<0||lineup.length!==4||new Set(lineup).size!==4)return [];
    const people=new Map((session.players||[]).filter(Boolean).map(p=>[String(p.id),p]));
    const side=(match.teamMode||event.teamMode)&&people.get(lineup[out])?.team;
    const exclude=new Set([...lineup,...(event.active||[]).flatMap(ids),...(session.reservations||[]).flatMap(ids)]);
    const queued=new Set();
    for(const q of [...(event.next||[]),...(event.expected||[]),...(event.serverStandby||[])]){
      const held=q?.reservationId||q?.partnerReservationId||q?.manualComposed||q?.restPass;
      for(const id of ids(q))(held?exclude:queued).add(id);
    }
    // The published level already includes the roster gender adjustment.
    // A final comparison rating takes precedence even when it is zero.
    function profile(p){
      if(!p)return null;
      if(Number.isFinite(p.skillRating)||Number.isFinite(p.level))return p;
      const level=quality.gradeLevel(p.grade,p.gender);
      return level==null?null:{...p,level:quality.skillBreakdown(p).level};
    }
    const partner=profile(people.get(lineup[out^1]));
    const opponents=(out<2?lineup.slice(2):lineup.slice(0,2)).map(id=>profile(people.get(id)));
    const ranked=[];
    for(const c of candidates||[]){
      const id=String(c?.id||''),p=people.get(id);
      if(!id||exclude.has(id)||c.playing||c.swap||p?.status!=='wait'||p.locked||p.currentMatchId||p.registrationCancelled||
         p.deferUntil>now||(side&&p.team!==side))continue;
      exclude.add(id);
      const player=profile(p),canCompare=!!(player&&partner&&opponents.every(Boolean));
      const games=Number(p.games)||0;
      const wait=globalThis.DailyWaitPriority?.waitMinutes?.(p,event.operationStartedAt||session.matchStartedAt,now)??0;
      const recovery=games&&p.waitFrom?Math.max(0,6-wait)*50:0;
      const moving=!!c.queued||queued.has(id);
      let score=games*170-4*Math.min(60,wait)+recovery;
      let fit=1,balanced=false;
      if(canCompare){
        const pair=[player,partner],balance=quality.dailyPairBalance(pair,opponents);
        const diff=Math.max(balance.rawDiff,balance.adjustedDiff);
        const gap=quality.partnerGap(pair);
        fit=balance.allowed&&gap<quality.constants.partnerGapHard?0:2;
        score+=quality.teamDiffPenalty(diff)+quality.partnerGapPenalty(pair);
        balanced=fit===0&&diff<=quality.constants.teamDiffTarget&&quality.partnerGap(opponents)<quality.constants.partnerGapHard;
      }
      const detail=!games?'첫 출전':wait?wait+'분 대기':'바로 출전';
      const reason=moving?'대진 이동 필요':balanced?'균형 · '+detail:detail;
      ranked.push({id,reason,moving,fit,score,wait});
    }
    return ranked.sort((a,b)=>a.moving-b.moving||a.fit-b.fit||a.score-b.score||b.wait-a.wait||a.id.localeCompare(b.id))
      .slice(0,3).map(({id,reason})=>({id,reason}));
  }

  return {evaluate,WARMUP_MS,substitutes};
});
