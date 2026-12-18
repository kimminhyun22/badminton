// One deterministic planner for the preview and the server transaction.
// Never accept a caller-supplied draw. Match numbers and array positions are stable.
(function(root){
'use strict';
const common=typeof module==='object'&&module.exports;
const field=common?require('./team-field-substitution'):root.TeamFieldSubstitution;
const fail=message=>{throw Error(message);};
const sides=['t1','t2'];
const names=m=>[...m.t1,...m.t2];
const grade=p=>p.gr||p.grade||'';
function rating(p){
  if(Number.isFinite(p.skillRating))return p.skillRating;
  const age=({'20대':0,'30대':-.2,'40대':-.5,'50대':-1.2,'60대+':-2})[p.a||p.ageGroup]||0;
  return Math.round((Number(p.l??p.level??4)-(['F','여'].includes(p.g||p.gender)?.5:0)+age)*10)/10;
}
function absent(d,n){
  const k=encodeURIComponent(n).replace(/[.#$[\]/']/g,'_');
  if(d.late&&typeof d.late==='object')return !!d.late[k];
  return !!(d.attendanceSeeded||d.attendanceMode==='rsvp')&&!d.attendance?.[k];
}
function summary(d){
  const goal=Number(d.gamesPerPlayer),players=new Map();
  for(const [i,team] of ['blue','red'].entries()){
    for(const p of d.members?.[team]||[]){
      const n=p.n||p.name;
      if(!n||players.has(n))fail('같은 이름 또는 빈 이름이 있습니다. 명단을 확인해 주세요.');
      players.set(n,{n,p,i,value:rating(p),out:absent(d,n),games:[]});
    }
  }
  for(const m of d.matches||[])if(!m.voided)for(const n of names(m))players.get(n)?.games.push(m.round);
  const all=[...players.values()],active=all.filter(x=>!x.out);
  return {goal,players,active,short:active.filter(x=>x.games.length<goal),away:all.filter(x=>x.out)};
}
function recommend(d,p){
  const {active,goal}=summary(d);
  const ranks=sides.map((_,i)=>{
    const list=active.filter(x=>x.i===i);
    return [list.reduce((v,x)=>v+goal-x.games.length,0),list.length,list.reduce((v,x)=>v+x.value,0)];
  });
  for(let j=0;j<2;j++)if(ranks[0][j]!==ranks[1][j])return ranks[0][j]<ranks[1][j]?'blue':'red';
  const avg=i=>ranks[i][2]/Math.max(1,ranks[i][1]);
  const withNew=i=>(ranks[i][2]+rating(p))/(ranks[i][1]+1);
  return Math.abs(withNew(0)-avg(1))<=Math.abs(withNew(1)-avg(0))?'blue':'red';
}
// Optimistic concurrency only. Authentication is checked independently by the callable.
function fingerprint(data){
  let a=2166136261,b=5381;
  const str=JSON.stringify(data);
  for(let i=0;i<str.length;i++){
    a=Math.imul(a^str.charCodeAt(i),16777619);
    b=Math.imul(b,33)^str.charCodeAt(i);
  }
  return (a>>>0).toString(36)+'-'+(b>>>0).toString(36);
}
// Both a manual reservation and an automatic redraw must be safe to adopt
// on the administrator's board. Only a redraw requires a player shortage.
function inspect(d,{locked=[],reservation=false}={}){
  if(d.expansionSupport!==1||d.matchMode!=='team')fail('관리자에서 최신 팀전으로 게시한 뒤 사용할 수 있습니다.');
  const rows=d.matches,current=d.currentRound,courts=d.courts;
  if(!Number.isSafeInteger(d.matchStartedAt)||d.matchStartedAt<1||d.finishedAt||d.endedAt||!Number.isSafeInteger(current)||current<1||
    !Array.isArray(rows)||!rows.some(m=>!m.win&&!m.voided))fail('진행 중인 팀전에서만 조정할 수 있습니다.');
  const {players,active,goal,short,away}=summary(d);
  if(!Number.isSafeInteger(goal)||goal<1||goal>12||!Number.isSafeInteger(courts)||courts<1||courts>32||players.size>160||rows.length>512)
    fail('경기 수와 코트 설정을 확인하세요.');
  if(!reservation&&!short.length)fail('이미 출전 가능한 전원이 목표 경기 수를 채웠습니다.');
  const all=[...players.values()];
  if(new Set(all.map(x=>x.n.normalize('NFC').replace(/\s+/g,'').toLowerCase())).size!==players.size||
    all.some(x=>!Number.isFinite(x.value)))fail('이름 또는 실력 점수를 확인해 주세요.');
  const ids=new Set(rows.map(m=>m.num)),occupied=new Set(),seen=new Set();
  if(!Array.isArray(locked)||locked.length>rows.length||locked.some(k=>!ids.has(k)))fail('고정할 경기 번호를 확인하세요.');
  const pins=[...new Set([...(d.expansion?.locked||[]),...locked])].sort((a,b)=>a-b);
  const manual=new Set([...(d.substitutions||[]).map(x=>x.matchNum),...pins]);
  const last=Math.max(...rows.map(m=>m.round));
  if(!Number.isSafeInteger(last)||last>512||ids.size!==rows.length||current!==Math.min(...rows.filter(m=>!m.win&&!m.voided).map(m=>m.round)))
    fail('진행 라운드와 대진 번호를 먼저 확인하세요.');
  // Preserve special events, assigned pairs and deliberately delayed starts across later additions.
  const delayed=new Set(d.expansion?.delayed||[]);
  if(!d.expansion)for(const x of all)if(x.games.length&&last>=5&&Math.min(...x.games)>last/2&&!x.p.addedByOfficial)delayed.add(x.n);
  for(const x of all)x.special=grade(x.p)==='S'||!!x.p.partnerName||!!x.p.fixedPartner||delayed.has(x.n);
  const fixed=[],editable=[],reserved=[];
  for(const m of rows){
    const slot=m.round+'_'+m.court;
    if(!Number.isSafeInteger(m.num)||m.num<1||m.num>rows.length||!Number.isSafeInteger(m.round)||m.round<1||
      !Number.isSafeInteger(m.court)||m.court<1||m.court>courts||occupied.has(slot)||m.t1.length!==2||m.t2.length!==2)
      fail('중복된 코트나 잘못된 경기 설정을 먼저 확인하세요.');
    occupied.add(slot);
    if(!m.voided)for(const n of names(m)){
      const k=m.round+'_'+n;
      if(!players.has(n)||seen.has(k))fail('기존 대진의 선수 누락이나 중복 출전을 먼저 확인하세요.');
      seen.add(k);
    }
    const lockedEvent=m.locked||m.fixed||m.event||m.isEvent||manual.has(m.num)||names(m).some(n=>players.get(n)?.special);
    if(lockedEvent)reserved.push(m.num);
    if(m.round<=current||m.win||m.voided||m.startAt||m.winAt||lockedEvent||d.resultInputs?.[slot]||d.resultConflicts?.[slot]||
       sides.some((k,i)=>m[k].some(n=>players.get(n)?.out||players.get(n)?.i!==i)))fixed.push(m.num);
    else editable.push(m);
  }
  return {rows,current,courts,players,active,goal,short,away,all,occupied,pins,last,delayed,fixed,editable,reserved};
}
function plan(d,{locked=[],compact=false}={}){
  if(typeof compact!=='boolean')fail('대진 시간을 다시 선택해 주세요.');
  const {rows,current,courts,players,active,goal,short,away,all,occupied,pins,last,delayed,fixed,editable,reserved}=inspect(d,{locked});
  const groups=sides.map((k,i)=>active.filter(x=>x.i===i));
  const pool=groups.map(team=>team.filter(x=>!x.special||x.games.length<goal));
  const deficits=groups.map(team=>team.reduce((v,x)=>v+Math.max(0,goal-x.games.length),0));
  const spare=groups.map((team,i)=>team.reduce((v,x)=>v+Math.min(Math.max(0,x.games.length-goal),editable.filter(m=>m[sides[i]].includes(x.n)).length),0));
  const lower=Math.max(0,...deficits.map((v,i)=>Math.ceil((v-spare[i])/2)));
  const upper=Math.max(...deficits.map(v=>Math.ceil(v/2)),...short.map(x=>goal-x.games.length));
  if(upper>48||lower+rows.length>512)fail('추가 인원이 많습니다. 관리자에서 남은 대진을 다시 생성하세요.');
  const member=n=>players.get(n).p;
  function gap(m){
    const [a,b,c,e]=names(m).map(n=>players.get(n).value);
    const raw=a+b-c-e,asym=Math.abs(a-b)-Math.abs(c-e),adj=raw-.35*asym;
    const risk=Math.abs(raw)>2.000001||Math.abs(adj)>(Math.abs(asym)>1.5&&raw*asym<0?1.500001:2.000001);
    return {raw:Math.abs(raw),adj:Math.abs(adj),risk,cost:raw*raw+2*adj*adj+(risk?40:0)};
  }
  function decorate(m){
    m.type=field.matchType(m,member)||'종목 미확인';
    for(const k of sides)m[k+'g']=m[k].map(n=>grade(member(n)));
    return m;
  }
  let seed=7919;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const pairKey=pair=>JSON.stringify([...pair].sort());
  const initialPairs=new Map();
  for(const m of rows)if(!m.voided)for(const k of sides){
    const key=pairKey(m[k]);
    initialPairs.set(key,(initialPairs.get(key)||0)+1);
  }
  const women=m=>names(m).every(n=>['F','여'].includes(member(n).g||member(n).gender));
  const originalWomen=rows.filter(m=>!m.voided&&women(m)).length;
  let free=0,available=0;
  for(let r=current+1;r<=last;r++){
    const before=free;
    for(let c=1;c<=courts;c++)if(!occupied.has(r+'_'+c))free++;
    if(free>before)available++;
  }
  // The live board skips voided rounds. Do not count an empty round as rest.
  const played=new Set(rows.filter(m=>!m.voided).map(m=>m.round));
  const missing=played.size!==last;
  function sequence(matches){
    if(!missing)return null;
    const order=[...new Set(matches.filter(m=>!m.voided).map(m=>m.round))].sort((a,b)=>a-b);
    return new Map(order.map((r,i)=>[r,i+1]));
  }
  // Costs based only on adjacent pairs cannot distinguish two doubles
  // from one triple. Check the actual overlapping windows, including history.
  function triples(set,r,omit){
    const has=k=>k!==omit&&set.has(k);
    return Number(has(r-2)&&has(r-1))+Number(has(r-1)&&has(r+1))+Number(has(r+1)&&has(r+2));
  }
  function runCost(games,seq){
    let sum=0;
    for(const rounds of games.values()){
      const set=seq?new Set([...rounds].map(r=>seq.get(r))):rounds;
      for(const r of set)if(set.has(r+1)&&set.has(r+2))sum++;
    }
    return sum;
  }
  // Reserve dates before finding partners. With three games in four available
  // rounds the only patterns without a triple are 1,2,4 and 1,3,4. A full
  // existing round needs a substitution; its outgoing player is owed a seat.
  function dated(start,span,trial,more=0){
    const dates=new Map(),capacity=new Map();
    for(const team of newcomers){
      const order=team.map(x=>({x,t:random()})).sort((a,b)=>a.t-b.t);
      const split=trial%3===0?Math.floor(team.length/2):Math.floor(random()*(team.length+1));
      for(const [i,{x}] of order.entries()){
        const rs=[start+1,start+(span===3||i<split?2:3),start+span];
        dates.set(x,rs);
        for(const r of rs){
          const counts=capacity.get(r)||[0,0];
          counts[x.i]++;
          capacity.set(r,counts);
        }
      }
    }
    const count=[];
    for(let r=last+1;r<=start+span;r++){
      // No invented rest rounds. A real match must run while the player rests.
      count.push(Math.max(1,Math.ceil(Math.max(...(capacity.get(r)||[0]))/2)));
    }
    if(count.some(n=>n>courts))return null;
    const initial=count.reduce((a,b)=>a+b,0);
    for(let total=initial;total<Math.max(lower,initial)+more;total++){
      const start=Math.floor(random()*count.length);
      let i=0;
      while(i<count.length&&count[(i+start)%count.length]>=courts)i++;
      if(i===count.length)return null;
      count[(i+start)%count.length]++;
    }
    const slots=count.flatMap((n,i)=>Array(n).fill(last+i+1));
    if(slots.length>upper+1||slots.length+rows.length>512)return null;
    return {dates,slots};
  }

  function attempt(extra,trial,pattern){
    const fillFirst=free&&trial%4===1;
    const packed=available+Math.ceil(Math.max(0,extra-free)/courts);
    const direct=trial%5===0?extra:Math.min(extra,packed,trial%5===1?1:trial%5===2?2:extra);
    const games=new Map(all.map(x=>[x.n,new Set(x.games)]));
    const count=n=>games.get(n).size,need=n=>Math.max(0,goal-count(n));
    const rest=(n,r)=>Number(games.get(n).has(r-1))+Number(games.get(n).has(r+1));
    const changes=new Map(),added=[],incoming=new Set();
    const incurs=(n,r)=>triples(games.get(n),r)>0;
    function transfer(i,x,r,surplus){
      const k=sides[i];
      let best=null;
      for(const original of editable){
        const m=changes.get(original.num)||original;
        if((r&&m.round!==r)||games.get(x.n).has(m.round))continue;
        for(const out of m[k]){
          if(incoming.has(out)||count(out)<goal||surplus!==(count(out)>goal))continue;
          const next={...m,[k]:m[k].map(n=>n===out?x.n:n)};
          const penalty=gap(next).cost+rest(x.n,m.round)*1.7+Number(initialPairs.has(pairKey(next[k])))*4
            +Number(incurs(x.n,m.round))*50+(women(m)&&!women(next)?1:0)+random()*noise*3;
          if(!best||best.penalty>penalty)best={out,next,penalty};
        }
      }
      if(!best)return false;
      const {next,out}=best;
      changes.set(next.num,next);
      games.get(out).delete(next.round);
      games.get(x.n).add(next.round);
      incoming.add(x.n);
      return true;
    }
    const noise=trial%4;
    // Reclaim only future surplus seats. If one newcomer needs more rounds than
    // we add, transfer another seat AND carry its original player's deficit forward.
    if(pattern){
      for(const [x,rs] of pattern.dates){
        for(const r of rs)if(r<=last&&!transfer(x.i,x,r,false))return null;
      }
    }else for(const i of [0,1]){
      let left=deficits[i];
      for(let iteration=0;iteration<deficits[i];iteration++){
        const owed=groups[i].filter(x=>need(x.n)>0).sort((a,b)=>need(b.n)-need(a.n));
        const surplus=left>extra*2;
        if(!surplus&&(!owed.length||need(owed[0].n)<=direct))break;
        if(!owed.some(x=>(surplus||need(x.n)>direct)&&transfer(i,x,0,surplus)))return null;
        if(surplus)left--;
      }
      if(left>extra*2)return null;
    }
    // Schedule distinct rounds for each player, using free courts before extending.
    const used=new Set(occupied);
    let end=last;
    for(let remaining=extra;remaining>0;remaining--){
      const owed=pool.map(team=>team.reduce((v,x)=>v+need(x.n),0));
      let best=null;
      const slot=pattern?.slots[extra-remaining];
      for(let r=slot||current+1;r<=(slot||end+1);r++){
        if(r>512)continue;
        let court=1;
        while(court<=courts&&(used.has(r+'_'+court)||d.resultInputs?.[r+'_'+court]||d.resultConflicts?.[r+'_'+court]))court++;
        if(court>courts)continue;
        const pairs=pool.map((team,i)=>{
          const due=pattern?team.filter(x=>pattern.dates.get(x)?.includes(r)&&!games.get(x.n).has(r)):[];
          const here=pattern?pattern.slots.slice(extra-remaining).filter(q=>q===r).length:0;
          const required=pattern?Math.max(0,due.length-2*(here-1)):0;
          const mandatory=team.filter(x=>need(x.n)>=remaining);
          if(mandatory.length>2||mandatory.some(x=>games.get(x.n).has(r)))return [];
          const list=team.filter(x=>!games.get(x.n).has(r)&&(!x.special||need(x.n))&&
              (!pattern?.dates.has(x)||due.includes(x)))
            .map(x=>({x,n:x.n,rank:-(mandatory.includes(x)?1000:0)-(due.includes(x)?500:0)
              -need(x.n)*100+count(x.n)*7+rest(x.n,r)*3+Number(incurs(x.n,r))*70+random()*6}))
            .sort((a,b)=>a.rank-b.rank).slice(0,Math.max(7,due.length));
          const choices=[];
          for(let a=0;a<list.length;a++)for(let b=a+1;b<list.length;b++){
            if(pattern&&Number(due.includes(list[a].x))+Number(due.includes(list[b].x))<required)continue;
            const pair=[list[a].n,list[b].n];
            if(mandatory.some(x=>!pair.includes(x.n))||owed[i]-pair.filter(n=>need(n)>0).length>2*(remaining-1))continue;
            const cost=pair.reduce((v,n)=>v+rest(n,r)*2+Number(incurs(n,r))*60+Math.max(0,count(n)-goal)*60-need(n)*2,0);
            choices.push({pair,cost:cost+(initialPairs.has(pairKey(pair))?5:0)});
          }
          return choices;
        });
        for(const b of pairs[0])for(const a of pairs[1]){
          const next={round:r,court,num:rows.length+added.length+1,t1:b.pair,t2:a.pair,isFiller:false};
          const score=b.cost+a.cost+gap(next).cost+(r>end?16:0)+random()*noise;
          // Explore one packing-first trial in four. Keep the other trials
          // for cases where using a free court would strand another player.
          if(fillFirst&&r>end&&best&&best.next.round<=end)continue;
          if(!best||score<best.score)best={next,score};
        }
      }
      if(!best)return null;
      const m=best.next;
      for(const n of names(m))games.get(n).add(m.round);
      used.add(m.round+'_'+m.court);
      end=Math.max(end,m.round);
      added.push(m);
    }
    if(active.some(x=>need(x.n)))return null;
    const modified=[...changes.values(),...added];
    const matches=rows.map(m=>changes.get(m.num)||m).concat(added);
    const pairs=new Set();
    let repeats=0,consecutive=0,over=0;
    for(const m of matches)if(!m.voided)for(const k of sides){
      const pair=pairKey(m[k]);
      if(pairs.has(pair))repeats++;
      pairs.add(pair);
    }
    for(const x of active){
      for(const r of games.get(x.n))if(games.get(x.n).has(r+1))consecutive++;
      over+=Math.max(0,count(x.n)-goal)**2;
    }
    const gaps=modified.map(gap);
    const burden=runCost(games,sequence(matches));
    const lost=originalWomen-matches.filter(m=>!m.voided&&women(m)).length;
    const cost=lost*1.2+over*80+repeats*6+consecutive*2+changes.size*2+gaps.reduce((v,g)=>v+g.cost,0);
    return {cost,burden,matches,modified,added,end,repeats,consecutive,gaps,
      totals:active.map(x=>({n:x.n,before:x.games.length,after:count(x.n)}))};
  }
  const attempts=Math.max(3,Math.min(48,Math.floor(13500/(Math.max(1,last-current)*Math.max(1,upper)*Math.max(1,upper)))));
  const byEnd=new Map();
  let shortest=null;
  function consider(c){
    if(!c)return;
    const prior=byEnd.get(c.end);
    const compare=prior&&(c.burden-prior.burden||c.added.length-prior.added.length||c.cost-prior.cost);
    if(!prior||compare<0){
      byEnd.set(c.end,c);
      if(!shortest||c.end<=shortest.end)shortest=c;
    }
  }
  for(let extra=lower;extra<=upper&&extra+rows.length<=512&&!shortest;extra++){
    for(let trial=0;trial<attempts;trial++)consider(attempt(extra,trial));
  }
  const newcomers=groups.map(team=>team.filter(x=>!x.games.length));
  // The general planner handles partial attendance, free courts and other goals.
  // Also try the tight 3/4-round plans for late arrivals.
  // A later first available slot can also follow a run of protected rounds.
  const start=free?current:editable.length?Math.min(...editable.map(m=>m.round))-1:last;
  const freshGroup=goal===3&&last-start<=3&&short.length<=12&&short.every(x=>!x.games.length);
  if(freshGroup){
    for(const span of [3,4]){
      if(start+span<=last||start+span>512||lower>(start+span-last)*courts)continue;
      for(let trial=0;trial<attempts;trial++){
        const pattern=dated(start,span,trial);
        if(pattern)consider(attempt(pattern.slots.length,trial,pattern));
      }
    }
  }
  if(!shortest)fail('미확정 경기와 출전 가능한 선수가 부족합니다. 팀별 인원과 고정 경기를 확인하세요. 원본은 유지됩니다.');
  function improve(best){
    // A second pass trades same-side seats around changed games only. This can
    // break repeated pairs or soften a large gap without adding a single game.
    const mutable=new Set([...editable,...best.added].map(m=>m.num));
    const edited=new Set(best.modified.map(m=>m.num));
    const rounds=new Map(all.map(x=>[x.n,new Set()]));
    const seq=sequence(best.matches);
    const position=r=>seq?seq.get(r):r;
    const actual=seq?[0,...seq.keys()]:null;
    const pairs=new Map();
    function addPair(pair,by){
      const key=pairKey(pair);
      pairs.set(key,(pairs.get(key)||0)+by);
    }
    for(const m of best.matches)if(!m.voided){
      for(const n of names(m))rounds.get(n).add(position(m.round));
      for(const k of sides)addPair(m[k],1);
    }
    const adjacency=(n,r)=>Number(rounds.get(n).has(r-1))+Number(rounds.get(n).has(r+1));
    // The seat being removed is not a neighbour of its replacement.
    const move=(n,from,to)=>from===to?0:
      triples(rounds.get(n),to,from)-triples(rounds.get(n),from);
    for(let pass=0;pass<Math.min(6,Math.ceil(3500/(edited.size*mutable.size)));pass++){
      let top=null;
      for(const [i,m] of best.matches.entries())if(edited.has(m.num)){
        for(const [j,b] of best.matches.entries())if(mutable.has(b.num)&&i!==j){
          for(const k of sides)for(const u of m[k])for(const v of b[k]){
            const r=position(m.round),s=position(b.round);
            if(u===v||players.get(u).special||players.get(v).special||
               (s!==r&&(rounds.get(u).has(s)||rounds.get(v).has(r))))continue;
            const x={...m,[k]:m[k].map(n=>n===u?v:n)},y={...b,[k]:b[k].map(n=>n===v?u:n)};
            if(x[k][0]===x[k][1]||y[k][0]===y[k][1])continue;
            const pairCost=pair=>Number((pairs.get(pairKey(pair))||0)>0);
            addPair(m[k],-1);addPair(b[k],-1);
            const repeat=pairCost(x[k])+pairCost(y[k])-pairCost(m[k])-pairCost(b[k]);
            addPair(m[k],1);addPair(b[k],1);
            const rests=adjacency(u,s)+adjacency(v,r)-adjacency(u,r)-adjacency(v,s)
              -(Math.abs(r-s)===1?2:0);
            const streak=move(u,r,s)+move(v,s,r);
            if(streak>0)continue;
            const g=gap(x),h=gap(y),oldG=gap(m),oldH=gap(b);
            if(Number(g.risk)+Number(h.risk)>Number(oldG.risk)+Number(oldH.risk))continue;
            const lost=Number(women(m))+Number(women(b))-Number(women(x))-Number(women(y));
            const delta=streak*100+g.cost+h.cost-oldG.cost-oldH.cost+repeat*6+rests*2+lost*.8+(edited.has(b.num)?0:3);
            if(delta<-.05&&(!top||delta<top.delta))top={delta,i,j,k,u,v,x,y};
          }
        }
      }
      if(!top)break;
      const {i,j,k,u,v,x,y}=top;
      rounds.get(u).delete(position(x.round));rounds.get(v).delete(position(y.round));
      rounds.get(v).add(position(x.round));rounds.get(u).add(position(y.round));
      addPair(best.matches[i][k],-1);addPair(best.matches[j][k],-1);
      addPair(x[k],1);addPair(y[k],1);
      best.matches[i]=x;best.matches[j]=y;
      edited.add(y.num);
    }
    best.added=best.matches.slice(rows.length);
    best.modified=best.matches.filter((m,i)=>edited.has(m.num)&&(!rows[i]||names(m).some((n,j)=>n!==names(rows[i])[j])));
    best.gaps=best.modified.map(gap);
    best.repeats=[...pairs.values()].reduce((sum,n)=>sum+Math.max(0,n-1),0);
    best.consecutive=[...rounds.values()].reduce((sum,set)=>sum+[...set].filter(r=>set.has(r+1)).length,0);
    best.burden=runCost(rounds);
    best.longRuns=[];
    for(const [n,rs] of rounds){
      for(const r of rs)if(!rs.has(r-1)&&rs.has(r+1)&&rs.has(r+2)){
        let to=r+2;
        while(rs.has(to+1))to++;
        best.longRuns.push({n,from:actual?actual[r]:r,to:actual?actual[to]:to});
      }
    }
    return best;
  }
  const fast=improve(shortest);
  const later=byEnd.get(fast.end+1);
  let other=fast.burden&&later?improve(later):fast;
  // If the tight rest plan has a strength warning, try one extra match on
  // a spare court at the same finish time. No one gets a fifth game for it.
  if(other!==fast&&other.burden<fast.burden&&other.gaps.some(g=>g.risk)&&
     freshGroup&&other.end-start===4){
    let backup=null;
    for(let trial=0;trial<attempts;trial++){
      const pattern=dated(start,4,trial,1);
      if(!pattern||pattern.slots.length>other.added.length+1)continue;
      const c=attempt(pattern.slots.length,trial,pattern);
      if(c&&c.burden<=other.burden&&c.totals.every(x=>x.after<=Math.max(x.before,goal+1))&&
         (!backup||c.cost<backup.cost))backup=c;
    }
    if(backup&&!improve(backup).gaps.some(g=>g.risk))other=backup;
  }
  const recommended=other.burden<fast.burden&&
    other.gaps.filter(g=>g.risk).length<=fast.gaps.filter(g=>g.risk).length&&
    Math.max(...other.totals.map(x=>x.after))<=Math.max(goal+1,...fast.totals.map(x=>x.after))?other:fast;
  const best=compact?fast:recommended;
  if(fast!==recommended){
    const alt=compact?recommended:fast;
    best.alternative={end:alt.end,longPlayers:new Set(alt.longRuns.map(x=>x.n)).size};
  }
  best.modified.forEach(decorate);
  const key=fingerprint(['team-field-v2',compact,d.matchStartedAt,d.expansion?.revision||0,current,goal,courts,d.pointSystem,pins,fixed,
    all.map(x=>[x.n,x.p.id,x.i,x.value,grade(x.p),x.p.g||x.p.gender,x.out,x.special]),
    rows.map(m=>[m.num,m.round,m.court,m.t1,m.t2,!!m.voided,m.win||'',m.startAt||0,m.winAt||0]),
    best.modified.map(m=>[m.num,m.round,m.court,m.t1,m.t2])]);
  return {...best,key,goal,last,lower,reserved,pins,delayed:[...delayed],away:away.map(x=>x.n)};
}
const api={summary,plan,rating,recommend,inspect,fingerprint};
if(common)module.exports=api;else root.TeamExpand=api;
})(typeof globalThis!=='undefined'?globalThis:this);
