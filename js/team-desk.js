// Team LIVE accepts a single draft. Only an authorized operator can review and send it.
(function(){
'use strict';
const expand=typeof module==='object'&&module.exports?require('../functions/team-expand'):window.TeamExpand;
const reserve=typeof module==='object'&&module.exports?require('../functions/team-reserve'):window.TeamReserve;
const field=typeof module==='object'&&module.exports?require('../functions/team-field-substitution'):window.TeamFieldSubstitution;
const guard=typeof module==='object'&&module.exports?require('../functions/team-desk-guard'):window.TeamDeskGuard;
const bad=msg=>{throw Error(msg);};
const key=s=>String(s||'').normalize('NFC').replace(/\s+/g,'').toLowerCase();
const name='([가-힣A-Za-z][가-힣A-Za-z0-9]{0,19})';
function entryLevel(grade,gender){
  return {S:7,A:6,B:5,C:4,D:3,E:2}[grade]-(gender==='F'?1:0);
}
function entryGoal(d){
  const goal=Number(d?.gamesPerPlayer);
  return d?.expansionSupport===1&&d.matchMode==='team'&&d.matchStartedAt&&d.currentRound&&
    Number.isSafeInteger(goal)&&goal>=1&&goal<=12&&d.matches?.some(m=>!m.win&&!m.voided)?goal:0;
}
function parse(value){
  if(typeof value!=='string'||value.length>120||/[\r\n]/.test(value))bad('지시를 한 줄씩 입력해 주세요.');
  const line=value.normalize('NFC').trim().replace(/[.!。]$/,'').replace(/(?:해줘|해주세요|해 주세요)$/,'').trim().replace(/[ \t]+/g,' ');
  const match=s=>line.match(new RegExp('^'+s+'$'));
  const num='([1-9][0-9]{0,2}) *(?:번(?: *경기)?) *';
  let m;
  if((m=match(name+' (지각|제외|휴식|도착|복귀|지각 등록|당일 취소|참가 취소|취소|불참|조퇴)')))
    return {kind:'late',person:m[1],late:!['도착','복귀'].includes(m[2]),reason:m[2]};
  if((m=match(num+name+'(?: 대신| →) '+name+'(?:으로|로)? (?:교체|교체 예약|예약)')))
    return {kind:'sub',num:+m[1],out:m[2],in:m[3]};
  if((m=match(name+' '+name+' 대 '+name+' '+name+' 예약')))return {kind:'reserve',names:m.slice(1)};
  if((m=match(num+'(청|홍)(?: *팀)? *(?:승리|승)(?: *(정정))?')))
    return {kind:'win',num:+m[1],win:m[2]==='청'?'t1':'t2',fix:!!m[3]};
  if((m=match('(?:전원 *)?([1-9][0-9]?) *게임 *맞추기')))return {kind:'expand',goal:+m[1]};
  if(/^(?:출전 *수 *맞추기|추가 *대진|대진 *재조정)$/.test(line))return {kind:'expand'};
  if((m=match(name+' (?:(청|홍)(?: *팀)? )?(남|여)(?:성)? (?:(20대|30대|40대|50대|60대[+]?) )?([sSaAbBcCdDeE]|초심)(?:조|급)? (?:추가|신규 등록|등록)')))
    return {kind:'add',person:m[1],team:m[2]?(m[2]==='청'?'blue':'red'):'',gender:m[3]==='남'?'M':'F',
      ...(m[4]?{ageGroup:m[4]==='60대'?'60대+':m[4]}:{}),grade:m[5]==='초심'?'E':m[5].toUpperCase()};
  if(line.includes('예약'))bad('같은 편 두 명 또는 청팀 두 명 대 홍팀 두 명을 지정하세요.');
  bad('한 줄로 입력하세요. 예) 2코트 청승, 마루 가람 교체, 마루 가람 예약');
}
function invitation(origin,id,start,rev=0){
  if(!/^[A-Z0-9]{6}$/.test(id)||!Number.isSafeInteger(start)||start<=0)bad('경기 정보를 다시 확인하세요.');
  if(!Number.isSafeInteger(rev)||rev<0)bad('경기 정보를 다시 확인하세요.');
  const path=new URL('view.html',origin);
  path.searchParams.set('id',id);
  return path.href+'#team='+start+'&rev='+rev+'&desk=';
}
function readDraft(url){
  const u=new URL(url),h=new URLSearchParams(u.hash.slice(1));
  if(!h.has('desk')&&!h.has('team'))return null;
  if(!h.has('rev'))bad(guard.reconnect);
  if(u.hash.length>1500||!/^\?id=[A-Z0-9]{6}(?:&utm_source=chatgpt\.com)?$/i.test(u.search)||[...h.keys()].length!==3||
      !/^(0|[1-9]\d{0,15})$/.test(h.get('rev'))||!Number.isSafeInteger(Number(h.get('rev')))||
      !/^\d{10,15}$/.test(h.get('team')||'')||!h.get('desk')||h.get('desk').length>120)bad('현재 경기의 AI 지시에서 다시 입력하세요.');
  return {start:Number(h.get('team')),rev:Number(h.get('rev')),line:h.get('desk')};
}
function player(people,query){
  const rows=people.filter(p=>key(p.n)===key(query));
  if(rows.length!==1)bad(rows.length?'동명이인입니다. 명단에서 직접 확인하세요.':'해당 선수가 없습니다. 신규 등록은 이름·성별·급수가 필요합니다.');
  return rows[0];
}
function openGames(matches,n){
  return matches.filter(m=>m&&!m.win&&!m.voided&&[...(m.t1||[]),...(m.t2||[])].includes(n))
    .sort((a,b)=>a.round-b.round||a.num-b.num);
}
// If ASR lost the outgoing name, use the named match as a question, never
// as evidence for picking a person. Preserve existing names, even off court.
function askLineup(text,ctx){
  const s=key(text).replace(/[.!。]$/,'');
  const parts=s.match(/^([1-9][0-9]{0,2})번(?:경기|게임)?(?:에서|에)?([가-힣]{2,4})대신([가-힣]{2,4}?)(?:으로|로)?(?:넣어|교체|바꿔|투입)(?:해)?(?:줘|주세요)?$/);
  if(!parts)return [];
  const [,number,lost,known]=parts;
  if(/아니|말고|빼지|하지|제외|지각|취소|정정|승리|금지|다음|못|않|나중|안돼|말아|아직|부상|내일/.test(s))return [];
  if(ctx.people.some(p=>lost.includes(key(p.n))||key(p.n)===known+'로'||key(p.n)===known+'으로'))return [];
  if(ctx.people.filter(p=>key(p.n)===known).length!==1)return [];
  const m=ctx.matches.find(m=>m.num===Number(number));
  if(!m||m.win||m.voided)return [];
  const options=[];
  for(const out of [...m.t1,...m.t2]){
    const sentence=number+'번 '+out+' 대신 '+known+' 교체';
    try{
      const proposal=plan(sentence,ctx);
      if(proposal.command.type!=='team-official-substitute')continue;
      options.push({line:proposal.title+(proposal.command.allowCrossTeam?' · 다른 팀':''),sentence,target:true,
        question:number+'번 경기에서 빠질 선수를 선택하세요. ‘'+lost+'’은 명단에 없습니다.'});
    }catch{/* Never suggest a player who cannot be replaced in this match. */}
  }
  if(!options.length)bad('이 경기에서 '+known+' 님으로 교체할 수 있는 선수가 없습니다.');
  return options;
}
function changes(people,matches,late){
  return people.filter(p=>late(p.n)).map(p=>({name:p.n,games:openGames(matches,p.n)}));
}
// A two-name request describes a pair, never a change of team. Complete
// the doubles fixture locally, then use the normal four-name server command.
function partnerLine(d,names){
  if(!expand?.inspect||!reserve?.plan||!field?.assess)bad('최신 팀전 링크에서 다시 열어 주세요.');
  const {players,rows,active,last,current,courts}=expand.inspect(d,{reservation:true});
  const team=names.map(n=>players.get(n));
  if(team.length!==2||new Set(names).size!==2||team.some(p=>!p))bad('오늘 출전하는 두 선수를 확인하세요.');
  const away=team.find(p=>p.out||p.p.registrationCancelled);
  if(away)bad(away.n+' 님은 제외 상태입니다. 도착 또는 복귀 후 예약하세요.');
  if(team[0].i!==team[1].i)bad('두 선수가 서로 다른 팀입니다. 같은 편 두 명 또는 청팀 두 명 대 홍팀 두 명을 지정하세요.');
  const existing=rows.find(m=>!m.voided&&!m.win&&[m.t1,m.t2].some(side=>names.every(n=>side.includes(n))));
  if(existing)bad('두 선수는 이미 '+existing.num+'번 경기에서 같은 편입니다. 한 판 더 하려면 상대 두 명까지 지정하세요.');
  const pool=active.filter(p=>p.i!==team[0].i&&!p.special&&!p.p.registrationCancelled);
  const member=n=>players.get(n).p;
  const tail=rows.filter(m=>m.round===last);
  const fits=last>current&&Math.max(...tail.map(m=>m.court))<courts&&
    !tail.some(m=>m.win||m.startAt||m.winAt||m.voided)&&!team.some(p=>p.games.includes(last));
  const keyOf=(a,b)=>JSON.stringify([a,b].sort());
  const repeats=new Set(),opponents=new Map();
  for(const m of rows)if(!m.voided){
    for(const side of [m.t1,m.t2])repeats.add(keyOf(...side));
    for(const n of names){
      const other=m.t1.includes(n)?m.t2:m.t2.includes(n)?m.t1:[];
      for(const x of other)opponents.set(x,(opponents.get(x)||0)+1);
    }
  }
  let best;
  for(let i=0;i<pool.length;i++)for(let j=i+1;j<pool.length;j++){
    const a=pool[i],b=pool[j],other=[a.n,b.n];
    const t1=team[0].i===0?names:other,t2=team[0].i===0?other:names;
    const score=field.assess({t1,t2},t1[0],member(t1[0]),member,expand.rating);
    if(!score.ratingsKnown)continue;
    const append=fits&&![a,b].some(x=>x.games.includes(last));
    const previous=append?last-1:last;
    // Apply the published close band first. Among comparable opponents
    // favor fewer appearances, fewer back-to-back games and new pairings.
    const rank=[Number(!score.allowed),Math.max(1,Math.ceil((score.adjustedGap-1e-9)/.2)),
      Math.max(a.games.length,b.games.length),a.games.length+b.games.length,
      [...team,a,b].filter(p=>p.games.includes(previous)).length,Number(!append),
      score.adjustedGap,score.rawGap,Number(repeats.has(keyOf(...other))),
      (opponents.get(a.n)||0)+(opponents.get(b.n)||0)];
    const first=best?rank.findIndex((v,k)=>v!==best.rank[k]):-1;
    if(!best||first>=0&&rank[first]<best.rank[first])best={rank,t1,t2};
  }
  if(!best)bad('자동으로 추천할 상대 두 명이 부족합니다. 청팀 두 명 대 홍팀 두 명으로 직접 지정하세요.');
  return best.t1.join(' ')+' 대 '+best.t2.join(' ')+' 예약';
}
function plan(line,ctx){
  const cmd=parse(line),{people,matches,rounds,late,options,started,label}=ctx;
  const target=q=>player(people,q);
  const identity=p=>[p.n,p.id||p.memberId||'',p.team];
  if(cmd.kind==='reserve'){
    if(!reserve||!ctx.d)bad('최신 팀전 링크에서 다시 열어 주세요.');
    return reserve.plan(ctx.d,cmd.names.map(n=>target(n).n));
  }
  if(cmd.kind==='expand'){
    if(!expand||!ctx.d)bad('최신 팀전 링크에서 다시 열어 주세요.');
    if(cmd.goal&&cmd.goal!==Number(ctx.d.gamesPerPlayer))bad('이 대회의 목표는 1인 '+ctx.d.gamesPerPlayer+'게임입니다.');
    const locked=ctx.locked||[],compact=!!ctx.compact,p=expand.plan(ctx.d,{locked,compact});
    const perRound={15:9,21:12,25:15}[ctx.d.pointSystem]||15;
    const longer=p.end-p.last,minutes=longer*perRound;
    const extra=p.totals.filter(x=>x.after>p.goal);
    const lines=[matches.length+' → '+p.matches.length+'경기 · '+p.last+' → '+p.end+'라운드'+
      (longer?' · 약 '+minutes+'분 연장 필요':' · 라운드 연장 없음')];
    const streaks=p.longRuns.map(x=>x.n+' '+x.from+'~'+x.to+'R');
    lines.push(streaks.length?'3연속 이상 · '+streaks.join(', '):'3연속 출전 없음');
    const alt=p.alternative;
    const diff=alt&&Math.abs(alt.end-p.end)*perRound;
    const switchLabel=alt&&((compact?'휴식 우선 보기 · 약 '+diff+'분 더':'시간 우선 보기 · 약 '+diff+'분 단축')+
      (alt.longPlayers?' · 3연속 이상 '+alt.longPlayers+'명':' · 3연속 없음'));
    if(alt)lines[0]=(compact?'시간 우선':'휴식 우선')+' · '+lines[0];
    const deficits=p.totals.filter(x=>x.before<p.goal);
    lines.push(...deficits.map(x=>x.n+' '+x.before+' → '+x.after+'게임 ('+
      p.matches.filter(m=>!m.voided&&[...m.t1,...m.t2].includes(x.n)).sort((a,b)=>a.round-b.round).map(m=>m.round+'R '+m.num+'번').join(' · ')+')'));
    lines.push(extra.length?'추가 출전 '+extra.length+'명 · '+extra.map(x=>x.n+' '+x.after+'회').join(', '):'출전 대상 모두 같은 횟수입니다.');
    lines.push('현재 라운드·기록·시작한 경기 유지'+(p.reserved.length?' · 고정 '+p.reserved.join(', ')+'번':''));
    if(p.away.length)lines.push('제외 '+p.away.join(', ')+' · 해당 자리는 그대로입니다. 불참이 확정되면 먼저 교체하세요.');
    const risk=p.gaps.some(g=>g.risk);
    lines.push('변경 경기 최대 전력 차  합계 '+Math.max(...p.gaps.map(g=>g.raw)).toFixed(2)+' · 파트너 보정 '+Math.max(...p.gaps.map(g=>g.adj)).toFixed(2));
    if(risk)lines.push('주의 · 권장 전력 차를 넘는 경기가 있습니다.');
    if(p.repeats)lines.push('파트너 반복 '+p.repeats+'회');
    for(const m of [...p.modified].sort((a,b)=>a.round-b.round||a.court-b.court)){
      const old=matches.find(o=>o.num===m.num);
      const diff=old?[...old.t1,...old.t2].map((n,i)=>n===[...m.t1,...m.t2][i]?'':n+'→'+[...m.t1,...m.t2][i]).filter(Boolean).join(' · '):'신규';
      lines.push(m.num+'번 '+m.round+'R '+m.court+'코트 · '+diff+'\n'+m.t1.join('·')+' 대 '+m.t2.join('·'));
    }
    lines.push('적용 후 한 번에 되돌릴 수 없습니다.'+(longer?' 종료 가능 시간을 확인하세요.':''));
    return {title:'출전 대상 '+p.totals.length+'명 · 최소 '+p.goal+'게임',note:lines.join('\n'),warning:!!(longer||risk||p.away.length||streaks.length),switchLabel,
      command:{type:'team-official-expand',expected:p.key,locked,compact}};
  }
  if(cmd.kind==='add'){
    if(people.some(p=>key(p.n)===key(cmd.person)))bad('이미 명단에 있는 선수입니다. 지각을 해제하려면 이름 뒤에 도착을 입력하세요.');
    const {grade,gender,person,ageGroup}=cmd;
    if(/^(?:선수|신규|명단|게스트|참가자|추가|한명|신입|청팀|홍팀|등록|누군가|아무개|회원|당일|오늘|지금|방금|지각자|두명|한명더|참가인원|손님|코치|임원)$/.test(person))bad('추가할 선수의 이름을 확인하세요.');
    const level=entryLevel(grade,gender);
    const team=cmd.team||(ctx.d&&expand?.recommend(ctx.d,{level,gender,ageGroup}));
    if(!team)bad('청팀 또는 홍팀을 지정해 주세요.');
    const after=entryGoal(ctx.d)?'':' 출전할 경기는 별도로 배정하세요.';
    return {title:person+' · '+label(team)+(cmd.team?'':' 추천')+' 명단 추가',note:(gender==='F'?'여':'남')+' · '+(ageGroup?ageGroup+' · ':'')+(grade==='E'?'초심':grade+'조')+' · 이번 팀전만 등록합니다.'+after,
      command:{type:'team-official-roster',action:'add',playerName:person,team,gender,grade,level,...(ageGroup?{ageGroup}:{})}};
  }
  if(cmd.kind==='late'){
    const p=target(cmd.person);
    if(late(p.n)===cmd.late)bad(cmd.late?'이미 제외된 선수입니다.':'이미 출전 가능한 선수입니다.');
    const remaining=openGames(matches,p.n).map(m=>m.num+'번');
    const absent=/취소|불참|조퇴/.test(cmd.reason);
    const reason=absent?cmd.reason+' · 출전 제외':cmd.reason.startsWith('지각')?'지각으로 일시 제외':'일시 제외';
    const seats=remaining.length?'남은 경기 '+remaining.join(' · '):'남은 배정 없음';
    const note=cmd.late?(absent?'명부와 기록은 유지합니다. 남은 자리는 경기별로 교체해 주세요.':cmd.reason==='휴식'?'현재 경기와 남은 배정은 유지합니다. 필요한 자리만 교체하고 돌아오면 복귀하세요.':'도착 전 필요한 자리만 교체하세요. 이후 경기는 그대로 둡니다.'):
      '교체한 경기는 되돌리지 않습니다. 남은 배정대로 출전합니다.';
    return {title:p.n+' · '+(cmd.late?reason:'도착 확인 및 복귀'),person:identity(p),
      note:seats+'\n'+note,
      command:{type:'team-official-late',playerName:p.n,late:cmd.late}};
  }
  const hits=matches.filter(m=>Number(m.num)===cmd.num);
  if(hits.length!==1||hits[0].voided)bad('진행할 경기 번호를 확인하세요.');
  const m=hits[0],round=Number(m.round);
  const place=round+'라운드 · '+m.court+'코트 · '+cmd.num+'번 경기';
  const sides=[...m.t1,...m.t2].map(n=>identity(target(n)));
  const info={place,sides,round};
  const expected={expectedT1:[...m.t1],expectedT2:[...m.t2],expectedRound:round,expectedCourt:Number(m.court)};
  if(cmd.kind==='win'){
    const before=String(m.win||'');
    if(before===cmd.win)bad('이미 같은 결과가 입력됐습니다.');
    if(!before&&round!==rounds[0])bad('현재 라운드 경기만 승패를 입력할 수 있습니다.');
    if(before&&!cmd.fix)bad('결과가 있는 경기입니다. 바꾸려면 지시 끝에 정정을 붙여 주세요.');
    if(!before&&cmd.fix)bad('정정할 결과가 없습니다. 승패를 먼저 입력하세요.');
    const side=v=>label(v==='t1'?'blue':'red')+' 승';
    return {...info,title:before?side(before)+' → '+side(cmd.win)+' 정정':side(cmd.win)+' 입력',
      note:m.t1.join(' · ')+' 대 '+m.t2.join(' · '),command:{type:'team-official-result',matchNum:cmd.num,win:cmd.win,expectedWin:before,...expected}};
  }
  const out=target(cmd.out),excluded=!!late(out.n);
  if(m.win)bad('끝난 경기는 교체할 수 없습니다.');
  if(!rounds.includes(round)&&!excluded)bad('현재와 다음 라운드만 교체합니다. 제외된 선수는 남은 경기도 바꿀 수 있습니다.');
  const incoming=target(people.some(p=>key(p.n)===key(cmd.in))?cmd.in:cmd.in.replace(/(?:으로|로)$/,''));
  if(![...m.t1,...m.t2].includes(out.n))bad('빠질 선수가 해당 경기에 없습니다.');
  if(late(incoming.n))bad('제외된 선수입니다. 도착을 먼저 확인하세요.');
  const candidates=options(m,out.n).filter(c=>c.name===incoming.n);
  if(candidates.length!==1)bad('이 라운드에 이미 출전하거나 교체할 수 없는 선수입니다.');
  const c=candidates[0],underway=started(m),marks=[];
  if(excluded)marks.push('제외된 선수의 이 경기만 변경합니다.');
  if(c.crossTeam)marks.push('상대 팀 선수 투입');
  if(c.formatChanged)marks.push('종목 변경 → '+c.predictedType);
  if(underway)marks.push('이미 시작한 경기');
  if(c.ratingsKnown){
    const mark=n=>n>0?'+'+n.toFixed(2):n.toFixed(2);
    marks.push('교체 팀 전력 차  합계 '+mark(c.rawBalance)+' · 파트너 보정 '+mark(c.adjustedBalance));
    if(!c.allowed)marks.push('권장 전력 차 초과');
  }else marks.push('전력 차 확인 불가');
  return {...info,excluded,title:out.n+' → '+incoming.n+' 교체',note:marks.join('\n'),person:identity(incoming),
    warning:!!(c.crossTeam||c.formatChanged||underway||!c.ratingsKnown||!c.allowed||c.rawBalance>.05||c.adjustedBalance>.05),
    command:{type:'team-official-substitute',matchNum:cmd.num,outName:out.n,inName:incoming.n,
      allowCrossTeam:!!c.crossTeam,allowStarted:underway,...expected}};
}
// Project the live overview into the public board format. No roster, login
// or grant data is handed to the display. Finished matches do not block calls.
function boardData(d,round,late,preload=false){
  const matches=(d.matches||[]).filter(m=>m?.round&&m.court&&!m.reservationCancelledAt).map(m=>({
    round:Number(m.round),court:Number(m.court),num:Number(m.num),done:!!(m.win||m.voided),winAt:Number(m.winAt)||0,
    t1:(m.t1||[]).slice(0,2),t2:(m.t2||[]).slice(0,2)
  })).sort((a,b)=>a.round-b.round||a.court-b.court);
  const active=matches.filter(m=>m.round===round);
  for(const m of active)m.callReady=!m.done&&[...m.t1,...m.t2].every(n=>n&&!late(n));
  const roundOpenedAt=Math.max(0,...matches.filter(m=>m.done&&m.round<round).map(m=>m.winAt));
  const playing=new Set(active.filter(m=>!m.done).flatMap(m=>[...m.t1,...m.t2]));
  const up=matches.find(m=>!m.done&&m.round!==round)?.round;
  const next=matches.filter(m=>m.round===up).map(m=>({...m,
    ready:!m.done&&[...m.t1,...m.t2].every(n=>n&&!playing.has(n)&&!late(n))}));
  // Keep later matches out of public projections and callable choices.
  const queue=preload&&round?matches.filter(m=>!m.done&&m.round>round&&m.round!==up):null;
  return {clubName:d.title||'청홍전',board:{round,active,next,roundOpenedAt,...(queue?{preload:queue}:{}),
    courts:Math.max(Number(d.courts)||1,...matches.map(m=>m.court)),
    pointSystem:d.pointSystem,gamesPerPlayer:d.gamesPerPlayer,
    completed:matches.filter(m=>m.done).length,operationStarted:true,paused:!!d.paused,ended:!round}};
}
if(typeof module==='object'&&module.exports){module.exports={parse,plan,partnerLine,readDraft,invitation,changes,boardData,askLineup};return;}

const el=s=>document.getElementById('teamDesk'+s);
const dialog=el(''),input=el('Input'),preview=el('Preview'),apply=el('Apply');
const root=document.getElementById('content');
if(!root||!dialog)return;
let adjusting=false,selectedNames=null;
let queued=null,owner='',snapshot=null,busy=false,rosterKey='',sourceRev=0;
let linkedDesk=false,fromLink=false,follow=null,followReadyAt=0,attendanceWait=null;
const changeBox=document.createElement('section');
changeBox.id='teamDeskChanges';
changeBox.hidden=true;
el('Status').after(changeBox);

// Synthetic trial only. Keep elapsed times in this dialog, never send names,
// timestamps or recordings to another service. This never submits a change.
const timed=new URLSearchParams(location.search).get('timing')==='1';
let trace,lastStage='';
function trialRoom(){
  return timed&&/^[a-f0-9]{32}$/.test(window._lastLiveData?.testMarker||'');
}
function displayStage(){
  const note=el('Trial');
  if(!note)return;
  note.hidden=!lastStage||!trialRoom();
  if(!note.hidden)note.textContent='최근 지시 · '+lastStage;
}
function clockEvent(step,tier){
  if(step==='start'){
    trace=trialRoom()?{}:null;
  }
  if(step==='stage'){
    if(trialRoom()){lastStage=tier;displayStage();}
    return;
  }
  if(!trace)return;
  trace[step]=performance.now();
  if(step==='response')trace.tier=tier==='fast'?'Fast':tier==='default'?'표준':'등급 미확인';
}
function showTiming(t){
  if(!t||!t.confirmed||!t.painted||!t.approved||!t.preview||!t.submitted||!t.tier||trace!==t||!dialog.open)return;
  const end=t.submitted;
  const seconds=n=>(n/1000).toFixed(2)+'초';
  const parts=[t.tier,'전송'+' → 대진판 '+seconds(t.painted-end),
    '제안 '+seconds(t.preview-end),'확인 '+seconds(t.approved-t.preview),'반영 '+seconds(t.painted-t.approved)];

  el('Status').append(document.createElement('br'),parts.join(' · '));
  clockEvent('stage',parts.join(' · '));
  trace=null;
}
function operator(){
  const op=boardOperator();
  return op&&!_liveFinished(op.d)?op:null;
}
// A finished game may still play its local closing broadcast. Commands
// continue to require operator(), including during a final review.
function boardOperator(){
  const d=window._lastLiveData;
  if(!d||!_isTeamLiveData(d)||!_usesFixedTeams(d)||!_canFixResult(d))return null;
  const start=Number(d.matchStartedAt||d.createdAt),v=_viewerInfo(d);
  if(!v||!v.n||!Number.isSafeInteger(start)||start<=0||Date.now()>=Number(d.expiresAt||start+48*3600000))return null;
  const people=_fieldMembers(d);
  const expected=v.operatorOnly&&v.isClubOfficial?0:1;
  // A private game's operator identity is independent of the playing roster.
  if(!globalThis.VaultPlay&&people.filter(p=>key(p.n)===key(v.n)).length!==expected)return null;
  return {d,v,people,start,id:JSON.stringify([liveId,start,v.id||v.memberId,v.n])};
}
function status(msg,error=false){
  el('Status').textContent=msg;
  el('Status').classList.toggle('error',error);
  if(error)el('Status').scrollIntoView?.({block:'nearest'});
}
function clear(msg=''){
  snapshot=null;choiceStamp=null;selectedBooking=null;selectedNames=null;
  preview.hidden=apply.hidden=true;
  el('Expand').hidden=false;
  preview.textContent='';
  status(msg,!!msg);
}
function reset(){
  if(adjusting){
    adjusting=false;
    el('Bookings').replaceChildren();
    el('Coverage').hidden=el('Bookings').hidden=true;
    dialog.classList.remove('adjusting');
  }
  attendanceWait?.(true);
  voice?.forget();
  voice?.cancel();
  voice?.setWriting(false);
  pendingChoices=null;pendingCourt=null;sourceRev=0;
  owner=rosterKey='';linkedDesk=fromLink=false;follow=null;followReadyAt=0;
  changeBox.replaceChildren();
  changeBox.hidden=true;
  dialog.querySelectorAll('details').forEach(node=>node.open=false);
  el('More').hidden=true;
  el('Locks').value='';
  clear();
  input.value='';
}
function deskContext({d,people}){
  return {d,people,matches:d.matches||[],rounds:_swappableRounds(d),
    late:_lateOn,options:(m,n)=>_substituteCandidates(d,m,n),started:m=>_isMatchUnderway(d,m),label:t=>liveTeamLabel(d,t)};
}
function voiceScope(){
  const op=operator();
  return op&&op.id===owner&&navigator.onLine!==false&&
    JSON.stringify([op.id,guard.revision(op.d),op.d.currentRound,op.d.matches,op.d.late,op.d.attendance,op.d.officials,
      op.people.map(p=>[p.n,p.id,p.team,p.skillRating]),el('Locks').value]);
}
// An approved attendance change is not a draft. After the live echo, keep
// just its person on this device. Never copy a previous operation or grant.
function attendanceAnchor(op,cmd){
  if(!voice||!op||fromLink||cmd.type!=='team-official-late'||document.hidden)return null;
  const person=cmd.playerName;
  const stamp=({d,id,people})=>JSON.stringify([id,d.currentRound,d.matches,d.attendance,d.officials,
    people.map(p=>[p.n,p.id||p.memberId,p.team,p.skillRating]),el('Locks').value,
    Object.entries(d.late||{}).filter(([k])=>k!==_attKey(person)).sort()]);
  return {person,rev:guard.revision(op.d),stamp:stamp(op),stampOf:stamp,live:true};
}
function syncAttendance(anchor,cmd){
  return new Promise(resolve=>{
    const finish=()=>{
      clearTimeout(timeout);attendanceWait=null;resolve();
    };
    const timeout=setTimeout(finish,1500);
    attendanceWait=stop=>{
      const op=operator();
      if(stop||!anchor.live||document.hidden||!dialog.open||!op||!voiceScope()||
          anchor.stampOf(op)!==anchor.stamp)return finish();
      const rev=guard.revision(op.d);
      if(rev===anchor.rev)return;
      const last=op.d.officialLog?.at(-1);
      if(rev===anchor.rev+1&&op.d.deskHistory?.[guard.effect(cmd)]===rev&&
          last?.type==='late'&&last.by===op.v.n&&last.undo?.playerName===anchor.person&&
          last.undo.late===!cmd.late&&_lateOn(anchor.person)===cmd.late){
        sourceRev=rev;
        voice.remember('attendance',[anchor.person]);
      }
      finish();
    };
    attendanceWait();
  });
}
// Resolve only a directed substitution. A court number is never a match
// number. Only reuse a pending, locally reviewed proposal on this exact board.
function swapChoices(text,token,prior=[]){
  if(fromLink||busy||!token)return [];
  const op=operator(),s=key(text).replace(/[.!。]$/,'');
  if(!op||op.id!==owner||/코트|라운드|하지|나중|금지|오면|취소|내일|아직|않|빼지|말아/.test(s))return [];
  if(/^[1-9][0-9]{0,2}번/.test(s)&&s.includes('대신')){
    const lineup=askLineup(text,deskContext(op));
    if(lineup.length)return lineup;
  }
  let out,incoming,num;
  const history=prior.at(-1);
  if(history?.kind==='swap'){
    const prev={outName:history.names[0],inName:history.names[1],matchNum:history.number};
    const correction=s.match(/^(?:아니|그럼|그러면|다시|대신)?([가-힣]{2,4}?)(?:님)?(?:으로|로)(?:교체|바꿔|변경|넣어)?(?:해)?(?:줘|주세요)?$/);
    const next=s.match(/^(?:아니|그럼|그러면)?([1-9][0-9]{0,2})번(?:경기)?(?:으로|로)(?:바꿔|변경)?(?:해)?(?:줘|주세요)?$/);
    if(next||correction){
      out=prev.outName;
      num=next?+next[1]:prev.matchNum;
      incoming=next?prev.inName:player(op.people,correction[1]).n;
    }
  }
  if(!out){
    if(/[0-9]|번|말고|아니|첫|다음|이번/.test(s)||!/교체|바꿔|대신|빼고|자리에|대타/.test(s))return [];
    let cmd;
    try{cmd=parse(window.VoiceIntents.interpret('1번 경기 '+text,'team',op.people.map(p=>p.n)));}catch{return [];}
    if(cmd.kind!=='sub')return [];
    out=cmd.out;incoming=cmd.in;
  }
  const ctx=deskContext(op),choices=[];
  for(const m of openGames(ctx.matches,out)){
    if(num&&num!==Number(m.num))continue;
    const sentence=m.num+'번 '+out+' 대신 '+incoming+' 교체';
    try{
      const proposal=plan(sentence,ctx);
      if(guard.check(op.d,{...proposal.command,desk:{start:op.start,rev:sourceRev}}))continue;
      choices.push({line:proposal.place+' · '+proposal.title,sentence,target:true,
        question:num?'직전 교체안을 이렇게 바꿀까요?':'교체할 경기를 선택하세요.'});
    }catch{/* Unavailable on this court or in this round. */}
  }
  if(!choices.length)bad('지금 '+out+' 님 대신 '+incoming+' 님이 들어갈 수 있는 경기가 없습니다. 출전 현황을 확인하세요.');
  return choices;
}
// Short speech-style instructions use the same live targets as the score cards.
// Picking a team or a reservation only creates a draft, never a submission.
let selectedBooking=null,choiceStamp=null,pendingCourt=null,pendingChoices=null;
function teamAction(request,op){
  const {action,court,rank,names,handoff}=request;
  const current=Number(op.d.currentRound)||_teamOfficialOverviewData(op.d).currentRound;
  const list=[];
  const active=op.d.matches.filter(m=>Number(m.round)===current&&!m.win&&!m.voided&&
    !m.waiting&&!['waiting','queued','pending','finished','void','대기','종료'].includes(m.status));
  if(action==='partner'){
    const line=partnerLine(op.d,names);
    voice?.cancel();
    input.value=line;
    return review(false,null,names);
  }
  if(action==='swap'||action==='status'){
    let games=active;
    if(action==='swap'&&(request.matchNum||request.nextRound)){
      const ctx=deskContext(op);
      games=ctx.matches.filter(m=>!m.voided&&!m.win&&(request.matchNum?
        Number(m.num)===request.matchNum:Number(m.round)===ctx.rounds[1]));
      if(!games.length)bad('교체할 수 있는 경기 번호와 라운드를 확인하세요.');
    }
    if(action==='swap'&&names.length===1&&!request.explicit&&!request.matchNum&&!request.nextRound&&
       !games.some(m=>[...m.t1,...m.t2].includes(names[0]))){
      const ctx=deskContext(op);
      games=ctx.matches.filter(m=>!m.win&&!m.voided&&Number(m.round)===ctx.rounds[1]);
    }
    if(action==='swap'&&names.length===2){
      const slots=names.map(n=>games.find(m=>[...m.t1,...m.t2].includes(n)));
      if(slots.every(Boolean))bad(slots[0]===slots[1]?'두 선수 모두 이미 이 경기에 있습니다. 다른 교체 선수를 지정하세요.':
        '두 선수 모두 같은 라운드에 출전합니다. 이 라운드에 배정되지 않은 선수를 지정하세요.');
    }
    const {out,incoming,match}=window.VoiceIntents.playerTarget(games,request);
    if(action==='status'){
      const absent=!!_lateOn(out);
      for(const [state,value] of absent?[['wait','복귀']]:[['rest','휴식'],['done','조퇴']]){
        if(!request.state||request.state===state)list.push({label:out+' · '+value,line:out+' '+value,state});
      }
      if(!list.length)bad(absent?'이미 제외된 선수입니다. 복귀할 수 있어요.':'이미 출전 가능한 선수입니다.');
    }else{
      if(match&&names.length===1)request.slotLabel=match.round+'라운드 · '+match.court+'코트 · '+match.num+'번 경기';
      if(incoming&&!request.mutual&&_lateOn(incoming))bad(incoming+' 님은 제외 상태입니다. 도착 또는 복귀 후 교체하세요.');
      const ctx=deskContext(op);
      if(!match){
        if(request.matchNum||request.nextRound||!incoming)bad('해당 경기의 교체 대상이 없습니다. 경기 번호와 선수 이름을 확인하세요.');
        const directions=request.mutual?[[out,incoming],[incoming,out]]:[[out,incoming]];
        for(const [from,to] of directions)for(const m of openGames(ctx.matches,from)){
          const line=m.num+'번 '+from+' 대신 '+to+' 교체';
          try{
            const p=plan(line,ctx);
            if(!guard.check(op.d,{...p.command,desk:{start:op.start,rev:sourceRev}}))
              list.push({label:p.place+' · '+p.title,line,incoming:to,matchNum:m.num});
          }catch{/* Not an eligible substitute for this game. */}
        }
        list.sort((a,b)=>a.matchNum-b.matchNum);
      }else{
        if(incoming&&_lateOn(incoming))bad(incoming+' 님은 제외 상태입니다. 도착 또는 복귀 후 교체하세요.');
        for(const c of ctx.options(match,out)){
          if(incoming&&c.name!==incoming||_lateOn(c.name)||op.people.filter(p=>p.n===c.name).length!==1)continue;
          list.push({label:c.name+(c.crossTeam?' · 상대 팀':''),line:match.num+'번 '+out+' 대신 '+c.name+' 교체',incoming:c.name});
        }
      }
      if(!list.length)bad('이 경기에서 교체할 수 없습니다. 같은 라운드 출전과 제외 상태를 확인하세요.');
    }
  }else if(action==='finish'){
    if(handoff)bad('청홍전에서는 이긴 팀을 먼저 입력하세요. 라운드가 끝나면 다음 대진으로 넘어갑니다.');
    const matches=names?.length
      ?[window.VoiceIntents.finishMatch(active,names,court)]
      :active.filter(m=>!court||Number(m.court)===court);
    if(!matches.length)bad('현재 라운드에 해당하는 진행 경기가 없습니다.');
    if(new Set(matches.map(m=>Number(m.court))).size!==matches.length)bad('코트가 겹칩니다. 경기 번호를 확인하세요.');
    if(matches.length===1)pendingCourt={scope:voiceScope(),num:matches[0].num,at:Date.now()};
    for(const m of matches)for(const [side,team] of [['t1','청'],['t2','홍']]){
      const label=m.court+'코트 · '+team+'팀 승 · '+m[side].join(' · ');
      list.push({label,line:m.num+'번 '+team+'팀 승'});
    }
  }else if(action==='unbook'){
    if(!reserve?.cancellations)bad('최신 팀전 화면에서 다시 열어 주세요.');
    for(const row of reserve.cancellations(op.d)){
      if((!rank||row.num===rank)&&names.every(n=>row.command.names.includes(n)))list.push(row);
    }
    if(!list.length)bad('취소할 수 있는 추가 예약이 없습니다. 기존 대진과 이미 시작한 경기는 유지합니다.');
  }else return;
  const stamp=choiceStamp={scope:voiceScope(),text:input.value};
  const choose=item=>{
    if(choiceStamp!==stamp||!dialog.open||busy)return;
    if(!stamp.scope||stamp.scope!==voiceScope()||input.value!==stamp.text)return clear('대진이 바뀌었습니다. 다시 확인하세요.');
    pendingCourt=pendingChoices=null;voice?.cancel();
    if(action!=='unbook')input.value=item.line;
    if(action==='unbook')input.value='예약 취소';
    review(false,action==='unbook'?item:null);
  };
  const player=action==='swap'||action==='status';
  if(list.length===1&&(!player||request.state||names.length===2))return choose(list[0]);
  if(action==='unbook'||player)pendingChoices={scope:stamp.scope,list,request,text:stamp.text,at:Date.now()};
  if(pendingCourt||pendingChoices){input.value='';stamp.text='';}
  preview.hidden=false;
  preview.textContent=action==='swap'?(names.length===1?(request.slotLabel?request.slotLabel+'\n':'')+names[0]+' 님 대신 들어갈 선수를 입력하거나 선택하세요.':'교체할 경기를 선택하세요.'):
    action==='status'?'변경할 상태를 입력하거나 선택하세요.':action==='finish'?'어느 팀이 이겼나요?':'취소할 예약 한 건을 선택하세요.';
  for(const [index,item] of list.entries()){
    const b=document.createElement('button');
    const prefix=action==='unbook'?'목록 '+(index+1)+' · ':player&&!item.matchNum?(index+1)+'. ':'';
    b.type='button';b.textContent=prefix+item.label;b.onclick=()=>choose(item);
    preview.append(b);
  }
  preview.scrollIntoView?.({block:'nearest'});
}
function build(compact=false){
  const op=operator();
  if(!op||op.id!==owner||!dialog.open)bad('운영진과 경기를 다시 확인해 주세요.');
  if(navigator.onLine===false)bad('인터넷 연결을 확인해 주세요.');
  const {d,people}=op;
  // Retain the original connection even after opening the fragment removes it
  // from the address bar. Only an explicit in-app control starts a fresh action.
  voice?.checkInput();
  let line=input.value.trim(),rev=sourceRev;
  if(selectedNames){
    const plan=reserve.plan(d,selectedNames);
    plan.command.desk={start:op.start,rev};
    const conflict=guard.check(d,plan.command);
    if(conflict)bad(conflict);
    return {owner,line,entered:input.value,plan};
  }
  if(selectedBooking){
    const row=reserve.cancellations(d).find(x=>x.num===selectedBooking.num);
    if(fromLink||!row||JSON.stringify(row)!==JSON.stringify(selectedBooking)||
      window.VoiceIntents.operation(line,'team',people.map(p=>p.n))?.action!=='unbook')
      bad('예약 내용이 바뀌었습니다. 다시 확인하세요.');
    const command={...row.command,desk:{start:op.start,rev}};
    const conflict=guard.check(d,command);
    if(conflict)bad(conflict);
    return {owner,line,entered:input.value,plan:{command,title:row.label+' 예약 취소',
      note:'선택한 예약 경기를 미실시로 표시합니다. 승수와 출전 수에 포함되지 않습니다.'}};
  }
  if(/^https?:\/\//i.test(line)){
    const url=new URL(line),draft=readDraft(line);
    if(!draft||url.origin!==location.origin||url.pathname!==location.pathname||
      url.searchParams.get('id')!==liveId||draft.start!==op.start)bad('다른 팀전의 링크입니다.');
    line=draft.line;
    rev=draft.rev;
  }
  if(!/^https?:\/\//i.test(input.value.trim())&&voice&&!queued){
    let literal;
    try{literal=parse(line);}catch(_){}
    const known=n=>!n||people.some(p=>key(p.n)===key(n));
    if(!literal||literal.kind!=='add'&&![literal.person,literal.out,literal.in].every(known)){
      if(line.length>240||/[#@/:]/.test(line))bad('지시 한 가지만 입력하세요.');
      if(literal){
        try{line=voice.translate(line);}catch(_){/* Show the original roster validation. */}
      }else line=voice.translate(line);
    }
  }
  const suggestion=voice?.draft();
  const locked=[...new Set([...el('Locks').value.split(/[,\s]+/).filter(Boolean).map(Number),...(suggestion?.locks||[])])];
  const proposed=plan(line,{...deskContext(op),locked,compact});
  const command=proposed.command;
  if(suggestion?.cover&&proposed.command.type==='team-official-late'&&proposed.command.late){
    const into=player(people,suggestion.cover).n;
    if(into===proposed.command.playerName||_lateOn(into))bad('교체할 선수의 출전 상태를 확인하세요.');
    proposed.cover=into;
    proposed.note+='\n지각을 먼저 적용하고 '+into+' 님이 들어갈 경기를 선택합니다. 교체는 별도 확인 후 적용됩니다.';
  }
  const goal=command.type==='team-official-roster'&&command.action==='add'&&entryGoal(d);
  if(suggestion?.followGoal&&suggestion.followGoal!==goal)bad('현재 팀전의 출전 목표를 확인하세요.');
  if(goal){
    proposed.followGoal=goal;
    proposed.keep=locked;
    proposed.note+='\n등록 후 전원 최소 '+goal+'게임 대진을 제안합니다. 확인 전에는 대진이 바뀌지 않습니다.';
    if(locked.length)proposed.note+='\n고정할 경기 '+locked.join(', ')+'번';
  }
  command.desk={start:op.start,rev};
  if(goal)command.desk.autoTeam=!parse(line).team;
  if(command.type==='team-official-substitute')command.desk.outAbsent=proposed.excluded;
  const conflict=guard.check(d,command);
  if(conflict)bad(conflict);
  return {owner,line,entered:input.value,plan:proposed};
}
function valid(last){
  try{return !!last&&last===snapshot&&JSON.stringify(last)===JSON.stringify(build(last.plan.command.compact));}
  catch(_){return false;}
}
// Only hand-written requests can open a menu. Links, GPT replies and
// repeated Enter on a preview never trigger a shortcut.
function menuRequest(op){
  const line=key(input.value).replace(/[!。.]$/,'');
  if(!line||/[?？\n\r#@]/.test(input.value)||document.hidden)return false;
  const s=line.replace(/(?:을|를)?(?:좀)?(?:메뉴|화면|창)?(?:을|를)?(?:열어|보여|띄워|보기|열기|보자|보여줘|들어가|으로가|로가)(?:줘|주세요|줄래|봐)?$/,'');
  const spec=window.VoiceIntents?.joinRequest?.(s!==line&&/^(?:선수|참가자|게스트)추가$/.test(s)?s:input.value,op.people.map(p=>p.n));
  if(spec){
    if(spec.name){
      const same=op.people.filter(p=>key(p.n)===key(spec.name));
      const short=spec.name.length===2&&op.people.filter(p=>p.n.length===3&&p.n.endsWith(spec.name));
      if(same.length||short?.length){
        const rows=same.length?same:short;
        if(rows.length>1)bad('이미 같은 이름이 있습니다. 팀 명단에서 성과 이름을 확인하세요.');
        const n=rows[0].n;
        if(_lateOn(n)&&spec.incomplete&&!spec.gender&&!spec.grade&&!spec.team&&!spec.ageGroup){
          input.value=n+' 도착';review();return true;
        }
        bad(n+' 님은 이미 명단에 있습니다.'+(_lateOn(n)?' 복귀하면 이름과 도착을 입력하세요.':''));
      }
    }
    if(!spec.incomplete){
      input.value=[spec.name,spec.team==='blue'?'청팀':spec.team?'홍팀':'',spec.gender==='M'?'남':'여',spec.ageGroup,spec.grade,'추가'].filter(Boolean).join(' ');
      review();return true;
    }
    if(typeof window.addTeamPlayer!=='function')bad('이름, 성별, 급수를 입력하세요. 예) 강하루 여 30대 B 추가');
    dialog.close();window.addTeamPlayer(spec);return true;
  }
  const roster=/^(?:(?:우리|전체|참가|오늘|청홍|양팀)?(?:팀|선수|참가자|회원|출전선수)?(?:명단|명부|목록|리스트)|선수상태|선수상태변경|제외복귀)$/.test(s);
  const single=line.match(/^([가-힣]{2,4}?)(?:님|선수)?(?:을|를|이|가)?(?:잠깐|일단)?(제외|도착|지각|불참|참가취소)(?:처리)?(?:해줘|해주세요|해|시켜줘)?$/);
  if(single){
    const hits=op.people.filter(p=>[p.n,...(p.n.length===3?[p.n.slice(1)]:[])].some(n=>
      n===single[1]||/[이가은]$/.test(n)&&n.slice(0,-1)===single[1]&&line.startsWith(n)));
    if(hits.length>1)bad('같은 이름이 있습니다. 성과 이름을 모두 입력하세요.');
    if(hits.length===1){
      voice?.cancel();
      input.value=hits[0].n+' '+single[2].replace('참가취소','참가 취소');
      review();return true;
    }
  }
  const bracket=s.match(/^(?:(현재|이번|다음|[1-9]\d{0,2})(?:라운드|[rR]))?(?:전체)?(?:대진표|대진|경기표|경기목록|경기일정)(?:전체)?$/);
  const swap=s.match(/^(?:(다음라운드|이번라운드|현재|진행중인)?(?:([1-9]\d{0,2})(코트|번경기|번게임|번)(?:에서|에|의)?)?)?(?:선수)?(?:교체|바꾸기|바꿔)(?:해|해줘|해주세요|하기|줘)?$/);
  const board=/^(?:회원)?대진판$/.test(s);
  const singleCall=line.match(/^([1-9]\d?)코트(?:만)?(?:다시)?(?:호명|불러)(?:해줘|해주세요|해|줘|주세요)?$/);
  const call=!!singleCall||/^(?:전체|전코트|다음(?:경기|대진|라운드|게임)?|준비된대진)(?:을|를)?(?:호명|불러|불러줘|불러주세요|불러봐)(?:해줘|해주세요|해)?$/.test(line);
  if(!roster&&!bracket&&!swap&&!board&&!call)return false;
  if(navigator.onLine===false||operator()?.id!==owner)bad('연결과 운영 권한을 확인하세요.');
  if(call&&globalThis.CourtCall?.isIPad?.()===false)bad('방송은 아이패드에서만 사용할 수 있어요.');
  if(board||call){
    if(!connected||!hasBoard())bad('대진판 연결을 확인하세요.');
    if(call){
      const state=boardData(op.d,_teamOfficialOverviewData(op.d).currentRound,_lateOn).board;
      const rows=globalThis.CourtCall?CourtCall.team(state,m=>m.ready&&!m.restPass):state.next.filter(m=>m.ready).map(m=>({m}));
      const court=Number(singleCall?.[1]);
      const available=singleCall?rows.some(c=>c.m.court===court)||state.active.some(m=>m.court===court&&m.callReady):rows.length;
      if(state.paused||!available)bad('지금 호명할 준비된 대진이 없습니다.');
    }
    dialog.close();
    if(!boardOwner)openBoard();
    if(call)window.clubBoardView.announce?.(Number(singleCall?.[1])||0);
    return true;
  }
  let filter,round;
  if(swap){
    const rounds=_swappableRounds(op.d);
    filter={};
    if(swap[2])filter[swap[3]==='코트'?'court':'num']=Number(swap[2]);
    if(swap[1]||filter.court)filter.round=swap[1]==='다음라운드'?rounds[1]:rounds[0];
    if(!window.openTeamSwapPicker||!_teamSwapMatches(op.d).some(m=>Object.keys(filter).every(k=>Number(m[k])===filter[k])))
      bad('지금 교체 가능한 경기와 코트 번호를 확인하세요.');
  }else if(bracket?.[1]){
    round=bracket[1]==='다음'?_swappableRounds(op.d)[1]:/현재|이번/.test(bracket[1])?Number(op.d.currentRound):Number(bracket[1]);
    if(!round||!document.getElementById('round_all_'+round))bad('해당 라운드가 없습니다.');
  }
  dialog.close();closeBoard();
  if(swap)window.openTeamSwapPicker(filter);
  else jumpToLiveSection(roster?'roster':'bracket',round);
  return true;
}
function followRegistration(cmd,goal,keep=[]){
  follow={owner,cmd,goal,keep,until:Date.now()+12000};
  status(cmd.playerName+' 등록 완료 · 명단 반영 후 대진을 제안합니다.');
}
// The manual form uses the same next step as a short text instruction.
// No draw is submitted until the operator reviews the new lineup.
window.teamDeskRegistration={level:entryLevel,after(cmd,actorKey){
  const op=operator();
  if(!op||busy||dialog.open||document.hidden||!el('Open')||actorKey!==_teamSwapKey(op.d,[]))return false;
  const goal=entryGoal(op.d);
  if(!goal)return false;
  open(op,null,true);
  input.blur();
  followRegistration(cmd,goal);
  refresh();
  return true;
}};

function review(manual=false,booking=null,requestedPair=null,compact=false,names=null){
  if(busy)return;
  if(voice?.listening()){voice.reveal();return;}
  if(manual)input.blur();
  // Repeated Enter on a resolved sentence must not start a second GPT call.
  if(manual&&snapshot&&input.value===snapshot.entered){
    if(!valid(snapshot))return clear('대진 또는 선수 상태가 바뀌었습니다. 내용을 다시 확인해 주세요.');
    apply.scrollIntoView({block:'nearest'});
    return;
  }
  if(manual&&timed){clockEvent('start');clockEvent('submitted');}
  clear();
  if(booking)selectedBooking=booking;
  if(names)selectedNames=names;
  if(manual&&!fromLink){
    const op=operator();
    if(!op||op.id!==owner)return;
    try{
      voice?.checkInput();
      const prior=pendingChoices;
      pendingChoices=null;
      if(prior&&Date.now()-prior.at<60000){
        const booking=prior.request.action==='unbook';
        let i;
        if(booking){
          try{i=window.VoiceIntents.choiceIndex(input.value,prior.list.map(r=>r.command));}
          catch(e){pendingChoices=prior;throw e;}
        }else i=window.VoiceIntents.playerReply(input.value,prior.request,prior.list,op.people.map(p=>p.n));
        if(i>=0){
          if(!prior.scope||prior.scope!==voiceScope())return clear('대진 또는 예약이 바뀌었습니다. 다시 선택하세요.');
          if(!booking){
            voice?.cancel();input.value=prior.list[i].line;
            return review(false);
          }
          input.value=prior.text;
          return review(false,prior.list[i]);
        }
      }
      const reply=pendingCourt&&key(input.value).match(/^(청|홍)(?:팀)?(?:이|가)?(?:승|승리|이겼어|이겼어요|이김)?[.!。]?$/);
      if(reply){
        if(!pendingCourt.scope||pendingCourt.scope!==voiceScope()||Date.now()-pendingCourt.at>60000)return clear('경기가 바뀌었습니다. 코트부터 다시 선택하세요.');
        input.value=pendingCourt.num+'번 '+reply[1]+'팀 승';
      }
      pendingCourt=null;
      if(!voice?.draft?.()&&menuRequest(op))return;
      const roster=op.people.map(p=>p.n);
      const request=!voice?.draft?.()&&(voice?.operation?voice.operation(roster,()=>review(true)):
        window.VoiceIntents?.operation?.(input.value,'team',roster));
      if(request?.action==='clarify')return;
      if(request?.action==='winner')input.value=request.court+'코트 '+request.team+'팀 승';
      else if(request)return teamAction(request,op);
    }catch(e){return clear(e.message);}
    if(voice?.route?.())return;
    try{
      const result=window.CourtResult?.resolve(input.value,{matches:op.d.matches,currentRound:Number(op.d.currentRound)||_teamOfficialOverviewData(op.d).currentRound,names:op.people.map(p=>p.n)});
      if(result){input.value=result;voice?.cancel();}
    }catch(e){return clear(e.message);}
    if(voice?.offerText())return;
  }
  try{
    snapshot=build(compact);
    const p=snapshot.plan;
    const automatic=requestedPair&&p.command.type==='team-official-reserve';
    if(!selectedBooking&&!selectedNames&&!fromLink&&!/^https?:/i.test(snapshot.entered.trim())){
      const cmd=parse(snapshot.line);
      if(cmd.kind==='sub')voice?.remember('swap',[p.command.outName,p.command.inName],cmd.num);
      else if(cmd.kind==='late'){
        const type=({휴식:'rest',복귀:'resume',도착:'arrival',조퇴:'leave',불참:'absent',취소:'absent','당일 취소':'absent','참가 취소':'absent'})[cmd.reason]||'late';
        voice?.remember(type,[cmd.person]);
      }else if(cmd.kind==='win'&&!cmd.fix)voice?.remember(cmd.win==='t1'?'blue':'red',[],cmd.num);
      else if(cmd.kind==='expand')voice?.remember('expand');
      else if(cmd.kind==='reserve')voice?.remember('reserve',cmd.names);
      else voice?.forget();
    }else voice?.forget();
    preview.textContent=[p.place,p.title,automatic?'상대 추천 · '+p.command.names.filter(n=>!requestedPair.includes(n)).join(' · '):'',p.note,p.command.action==='add'?'이름 철자와 급수를 확인하세요.':''].filter(Boolean).join('\n');
    if(p.switchLabel){
      const prior=snapshot;
      const button=document.createElement('button');
      button.type='button';
      button.textContent=p.switchLabel;
      button.onclick=()=>{
        if(busy||snapshot!==prior)return;
        if(!valid(prior))return clear('대진이 바뀌었습니다. 다시 확인하세요.');
        followReadyAt=Date.now()+750;
        review(false,null,null,!prior.plan.command.compact);
      };
      const text=preview.textContent.split('\n');
      preview.textContent=text.slice(0,4).join('\n');
      preview.append(button,text.slice(4).join('\n'));
    }
    preview.classList.toggle('warn',!!p.warning);
    apply.classList.toggle('warn',!!p.warning);
    apply.textContent=selectedBooking?'확인하고 예약 취소':p.command.type==='team-official-expand'?'확인하고 대진 적용':p.warning?'주의사항 확인 후 교체':'확인하고 적용';
    if(p.command.type==='team-official-reserve')apply.textContent='확인하고 1경기 예약';
    if(p.command.type==='team-official-substitute')apply.textContent=p.warning?'주의사항 확인 후 교체':'확인하고 교체';
    if(p.command.action==='add')apply.textContent=p.followGoal?'선수 등록 후 대진 보기':'확인하고 선수 등록';
    if(p.cover)apply.textContent='지각 적용 후 교체할 경기 보기';
    // Rebuilding a displayed plan would silently reset the selected finish time.
    el('Expand').hidden=p.command.type==='team-official-expand';
    preview.hidden=apply.hidden=false;
    if(trace?.response&&!trace.approved)clockEvent('preview');
    input.blur();
    if(p.command.type==='team-official-expand')preview.scrollIntoView({block:'start'});
    else apply.scrollIntoView({block:'nearest'});
  }catch(err){
    if(manual&&!fromLink&&voice&&operator()?.id===owner&&!/^https?:/i.test(input.value.trim())){
      let parsed;
      try{parsed=parse(input.value);}catch(_){}
      if(!parsed){
        try{voice.translate(input.value);}
        catch(_){if(voice.ask(input.value))return;}
      }
    }
    clear(err.message);
  }
}
// The shared exclusion flag is reversible. No replacements are implied by it.
// Use roster identities directly. All changes still go through the guarded preview.
function bookingControls(op,stamp){
  const box=el('Bookings');
  box.replaceChildren();
  box.hidden=true;
  if(!reserve||!op.d.currentRound||op.d.expansionSupport!==1)return;
  const make=(parent,tag,text)=>{
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    if(tag==='button')node.type='button';
    parent.append(node);
    return node;
  };
  function choose(fn){
    const live=operator();
    if(busy||!dialog.open||!adjusting)return;
    if(!live||owner!==live.id||stamp!==rosterKey||guard.revision(live.d)!==revision)
      return clear('대진이 변경되었습니다. 다시 확인하세요.');
    follow=null;
    voice?.cancel();
    sourceRev=revision;
    clear();
    try{fn(live);}catch(e){status(e.message,true);}
    (preview.hidden?el('Status'):preview).scrollIntoView({block:'nearest'});
  }
  const revision=guard.revision(op.d);
  const book=make(box,'details');
  make(book,'summary','추가 경기 예약');
  make(book,'p','같은 팀 두 명을 고르면 상대를 추천합니다. 네 명을 모두 지정해도 됩니다.');
  const fields=[];
  for(const side of ['blue','red']){
    const team=side==='blue'?'청팀':'홍팀';
    const names=(op.d.members?.[side]||[]).filter(p=>!p.registrationCancelled)
      .map(p=>p.n||p.name).filter(n=>n&&!_lateOn(n)).sort((a,b)=>a.localeCompare(b,'ko'));
    const group=make(book,'div');
    make(group,'strong',team);
    for(let i=1;i<=2;i++){
      const pick=make(group,'select');
      pick.setAttribute('aria-label',team+' 선수 '+i);
      make(pick,'option','선수 '+i).value='';
      names.forEach(n=>make(pick,'option',n).value=n);
      pick.onchange=()=>{if(!busy)clear();};
      fields.push(pick);
    }
  }
  make(book,'button','예약 대진 확인').onclick=()=>choose(live=>{
    const names=fields.map(x=>x.value).filter(Boolean);
    if(names.length===2)return teamAction({action:'partner',names},live);
    if(names.length!==4)bad('같은 팀 두 명 또는 양 팀 두 명씩 선택하세요.');
    input.value='경기 예약';
    review(false,null,null,false,names);
  });
  for(const row of reserve.cancellations(op.d)){
    make(box,'button',row.label+' 예약 취소').onclick=()=>choose(()=>{
      input.value='예약 취소';
      review(false,row);
    });
  }
  box.hidden=false;
}
function showChanges(op){
  const matches=op.d.matches||[];
  const list=changes(op.people,matches,_lateOn);
  const total=list.reduce((sum,x)=>sum+x.games.length,0);
  const summary='제외 '+list.length+'명 · 남은 '+total+'자리';
  let shortage=null;
  if(expand&&op.d.expansionSupport===1&&op.d.currentRound){
    try{shortage=expand.summary(op.d);}catch(_){}
  }
  const deficit=shortage?.short.length||0;
  const badge=el('Open')?.querySelector('small');
  if(badge){
    badge.hidden=!list.length&&!deficit;
    badge.textContent=[list.length?summary:'',deficit?'출전 부족 '+deficit+'명':''].filter(Boolean).join(' · ');
  }
  if(!dialog.open||op.id!==owner||busy)return;
  el('More').hidden=!deficit;
  if(deficit){
    el('Short').textContent=shortage.short.map(x=>x.n+' '+x.games.length+'/'+shortage.goal+'회').join(' · ');
    el('Expand').textContent='전원 '+shortage.goal+'게임 맞추기';
  }
  const stamp=JSON.stringify([op.id,op.people,matches,list,op.d.currentRound,guard.revision(op.d)]);
  if(stamp===rosterKey)return;
  rosterKey=stamp;
  if(adjusting){
    const tip=el('Coverage');
    tip.hidden=!!deficit;
    tip.textContent=list.length?'제외된 선수의 남은 자리를 확인하세요.':
      shortage?'전원 '+shortage.goal+'게임 이상 배정':'조정할 출전 정보가 없습니다.';
    bookingControls(op,stamp);
  }
  changeBox.replaceChildren();
  changeBox.hidden=!list.length;
  if(!list.length)return;
  const make=(parent,tag,text)=>{
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    parent.append(node);
    return node;
  };
  make(changeBox,'strong',summary);
  make(changeBox,'small','지각은 도착 전 경기만, 당일 취소·조퇴는 남은 경기마다 교체하세요. 이미 바꾼 자리는 복귀해도 유지됩니다.');
  for(const {name,games} of list){
    const section=make(changeBox,'div');
    make(section,'b',name+' · '+(games.length?games.length+'경기 남음':'남은 배정 없음'));
    const back=make(section,'button','도착 · 복귀');
    back.type='button';
    back.onclick=()=>pick(name+' 도착');
    for(const m of games){
      const label=make(changeBox,'label',m.num+'번 · '+m.round+'라운드 · '+m.court+'코트'+(_isMatchUnderway(op.d,m)?' · 시작됨':''));
      const choices=_substituteCandidates(op.d,m,name);
      const select=make(label,'select');
      select.dataset.num=m.num;
      select.dataset.out=name;
      select.setAttribute('aria-label',name+' '+m.num+'번 대체 선수');
      make(select,'option',choices.length?'대체 선수 선택':'교체 가능한 선수 없음').value='';
      select.disabled=!choices.length;
      for(const c of choices){
        const gap=c.ratingsKnown?'격차 '+Math.abs(c.adjustedBalance).toFixed(2):'전력 미확인';
        const team=c.crossTeam?'상대팀':'같은 팀';
        const option=make(select,'option',c.name+' · '+team+' · '+gap+' · '+c.games+'경기');
        option.value=c.name;
      }
      select.onchange=()=>{
        const selected=select.value;
        select.value='';
        if(selected)pick(m.num+'번 '+name+' 대신 '+selected+' 교체');
      };
    }
  }
  function pick(line){
    voice?.cancel();
    if(busy||operator()?.id!==owner)return;
    follow=null;
    sourceRev=guard.revision(operator().d);
    input.value=line;
    review();
    preview.scrollIntoView({block:'center'});
  }
}
const voice=window.VoiceDesk?.mount({
  dialog,input,mode:'team',timing:timed?clockEvent:undefined,
  scope:voiceScope,context:swapChoices,
  live(){
    const op=operator();
    if(!op||op.id!==owner)return [];
    const currentRound=Number(op.d.currentRound)||_teamOfficialOverviewData(op.d).currentRound;
    const b=boardData(op.d,currentRound,_lateOn).board;
    return [...b.active,...b.next].map(m=>[m.court+'코트 · '+m.num+'번 '+(m.done?'종료':m.round===currentRound?'현재':'다음'),m]);
  },
  names:()=>operator()?.people.map(p=>p.n)||[],
  async cloud(text,valid,prior,task){
    const op=operator();
    const blocked=message=>({blocked:true,message});
    if(fromLink||!op||op.id!==owner||!valid()||busy)return blocked('현재 임원과 경기 상태를 확인하세요.');
    if(new URLSearchParams(location.search).has('sample'))return blocked('연습에서는 기기에서만 해석합니다.');
    if(globalThis.VaultPlay)return globalThis.VaultPlay.interpret(text,prior,!linkedDesk,task);
    if(!/^[A-Z0-9]{6}$/.test(liveId))return blocked('팀전 링크를 확인하세요.');
    if(!window.firebase?.functions)return blocked('GPT 연결을 준비하지 못했어요. 화면을 새로 열어 주세요.');
    const grantToken=await ensureTeamOfficialGrant(op.d);
    if(!grantToken||!valid()||_teamGrantName!==op.v.n)return blocked('GPT 전송 전 임원 권한을 확인하지 못했어요. 다시 로그인해 주세요.');
    const ask=firebase.functions().httpsCallable('interpretVoiceDesk',{timeout:18000});
    if(timed)clockEvent('stage','서버에 해석 요청');
    return (await ask({mode:'team',gameId:liveId,start:op.start,grantToken,text,...(task?{task}:{}),...(!linkedDesk?{learning:true}:{}),...(prior?.length?{prior}:{})})).data;
  },
  validate({line,locks,followGoal}){
    const op=operator(),cmd=parse(line);
    if(followGoal&&(cmd.kind!=='add'||op.d.expansionSupport!==1||Number(op.d.gamesPerPlayer)!==followGoal))
      bad('현재 대회의 출전 목표와 추가 인원을 확인하세요.');
    if(locks.length&&((cmd.kind!=='expand'&&!followGoal)||!locks.every(n=>op.d.matches.some(m=>m.num===n))))
      bad('고정할 경기 번호를 확인하세요.');
    return cmd.names||[cmd.person,cmd.out,cmd.in].filter(Boolean);
  },
  reset(){clear();follow=null;fromLink=false;sourceRev=guard.revision(operator().d);},
  review
});
window.openTeamAdjustment=()=>{
  const op=operator();
  if(op&&!document.hidden&&!dialog.open)open(op,null,true);
};
function open(op,draft,adjust=false){
  if(busy||!op)return;
  trace=null;
  reset();
  owner=op.id;
  adjusting=adjust;
  if(adjust)dialog.classList.add('adjusting');
  el('Title').textContent=adjust?'대진 조정':'팀전 AI 지시';
  el('Owner').textContent=op.v.n+' · '+(op.d.title||'청홍전')+' · '+liveId;
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
  showChanges(op);
  linkedDesk=!!draft;
  if(!draft){
    sourceRev=guard.revision(op.d);
    if(adjust)return;
    input.placeholder='예) 마루 가람 예약 · 하루 여 B 추가';
    if(voice)voice.setWriting(true,true);
    else {dialog.querySelector('[data-voice-editor]').hidden=false;input.focus();}
    return;
  }
  voice?.setWriting(true);
  if(draft.error||draft.start!==op.start)return clear(draft.error||'다른 팀전의 지시입니다. 현재 경기에서 다시 입력하세요.');
  fromLink=true;sourceRev=draft.rev;
  input.value=draft.line;
  review();
}
let boardOwner='',boardTimer,connected=false;
function forgetBoard(){
  boardOwner='';
  clearInterval(boardTimer);
}
function hasBoard(){return !!(window.clubBoardView&&root.querySelector('.team-official-overview-head'));}
function closeBoard(){
  if(!boardOwner)return;
  forgetBoard();
  window.clubBoardView.clear();
}
async function voiceLines(rows,ownerNow){
  const op=boardOperator();
  if(!op||ownerNow()!==op.id||!connected||document.hidden)throw Error('board');
  const grantToken=await ensureTeamOfficialGrant(op.d);
  if(!grantToken||_teamGrantName!==op.v.n||ownerNow()!==op.id||boardOperator()?.id!==op.id||!connected||document.hidden)throw Error('operator');
  if(globalThis.VaultPlay)return globalThis.VaultPlay.broadcast({rows},true);
  const send=firebase.functions().httpsCallable('courtVoiceLine',{timeout:105000});
  return (await send({rows,mode:'team',gameId:liveId,start:op.start,grantToken})).data;
}
const mainSync=globalThis.CourtCall?.mainSender?.(()=>{
  const op=boardOperator();
  if(!op||!hasBoard())return;
  const ended=_liveFinished(op.d),scope=globalThis.VaultPlay?.scope;
  const b=boardData(op.d,ended?0:_teamOfficialOverviewData(op.d).currentRound,_lateOn,true).board;
  const sample=new URLSearchParams(location.search).has('sample');
  const lines=ended||b.paused?[]:CourtCall.team(b,m=>m.ready&&!m.restPass);
  const active=ended||b.paused?[]:CourtCall.team({...b,next:[],active:b.active.filter(m=>!m.done)},()=>false);
  const courts=[...new Map([...lines,...active].map(c=>[c.m.court,c])).values()].sort((a,b)=>a.m.court-b.m.court);
  const ownerNow=()=>hasBoard()&&globalThis.VaultPlay?.scope===scope?op.id:'';
  return {key:JSON.stringify([op.id,scope]),ready:!sample&&connected,sample,team:true,ended,
    board:b,local:window.clubBoardView.audio,choice:CourtCall.batch(lines),courts,
    lines:rows=>voiceLines(rows,ownerNow)};
});
function paintBoard(op){
  if(!boardOwner)return;
  if(boardOwner!==op?.id||!hasBoard())return closeBoard();
  const finished=_liveFinished(op.d);
  const currentRound=finished?0:_teamOfficialOverviewData(op.d).currentRound;
  const id=boardOwner,scope=globalThis.VaultPlay?.scope;
  const view=boardData(op.d,currentRound,_lateOn,true);
  if(finished)view.board.next=[];
  window.clubBoardView.show(view,{
    connected,onClose:forgetBoard,
    broadcast:!new URLSearchParams(location.search).has('sample')&&(globalThis.VaultPlay||window.firebase?.functions)?
      {key:JSON.stringify([id,scope]),local:true,lines:rows=>voiceLines(rows,()=>hasBoard()&&globalThis.VaultPlay?.scope===scope?id:'')}:null,
    onVoice:voice&&!finished?()=>{
      if(boardOwner!==id||operator()?.id!==id||!connected||document.hidden||busy||dialog.open)return;
      // Keep the user gesture alive for iOS and stack the review above the board.
      el('Open')?.click();
    }:undefined
  });
  const t=trace,c=t?.command;
  if(c&&!t.scheduled&&!document.hidden&&dialog.open&&hasBoard()&&document.getElementById('clubPublicBoard')?.open){
    const m=op.d.matches.find(x=>x.num===c.matchNum);
    if(m&&[...m.t1,...m.t2].includes(c.inName)&&![...m.t1,...m.t2].includes(c.outName)){
      const shown=boardData(op.d,currentRound,_lateOn).board;
      if(![...shown.active,...shown.next].some(x=>x.num===m.num))return;
      t.scheduled=true;
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        if(trace!==t||document.hidden||!dialog.open||boardOwner!==id)return;
        t.painted=performance.now();
        showTiming(t);
      }));
    }
  }
}
function openBoard(){
  const op=boardOperator();
  if(!op||dialog.open||busy||boardOwner||!hasBoard())return;
  boardOwner=op.id;
  paintBoard(op);
  boardTimer=setInterval(()=>{
    const current=boardOperator();
    if(!current||current.id!==boardOwner)return refresh();
    if(!document.hidden)paintBoard(current);
  },10000);
}
function connection(value){
  connected=value;
  mainSync?.();
  if(!value&&dialog.open&&boardOwner){dialog.close();reset();}
  paintBoard(boardOperator());
}
if(typeof _vaultTeamId!=='undefined'&&_vaultTeamId){
  window.vaultTeamConnection=connection;
  connected=!!globalThis.VaultPlay?.canOperate();
}
if(typeof liveDb!=='undefined'&&liveDb&&window.clubBoardView){
  liveDb.ref('.info/connected').on('value',s=>connection(s.val()===true),()=>connection(false));
}
window.addEventListener('offline',()=>connection(false));
window.addEventListener('pagehide',()=>{
  closeBoard();
  if(dialog.open){dialog.close();reset();}
});
window.addEventListener('pageshow',()=>refresh());
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
function refresh(){
  const op=operator(),d=window._lastLiveData,head=root.querySelector('.team-official-overview-head');
  if(dialog.open&&(!op||op.id!==owner||!head)){dialog.close();reset();}
  if(!op||!head){
    const display=head&&window.clubBoardView&&boardOperator();
    lastStage='';
    el('Entry')?.remove();
    if(display)paintBoard(display);
    else closeBoard();
    mainSync?.();
    if(d&&_viewerInfo(d))queued=null;
    return;
  }
  if(!el('Open')){
    const entry=document.createElement('div');
    entry.id='teamDeskEntry';
    entry.className='voice-entry';
    const b=document.createElement('button');
    b.type='button';
    b.setAttribute('aria-haspopup','dialog');
    b.id='teamDeskOpen';
    b.hidden=entry.hidden=true;
    b.setAttribute('aria-label','AI 지시');
    b.setAttribute('aria-controls','teamDesk');
    b.innerHTML='<svg class="desk-symbol" aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4q1 7 8 8-7 1-8 8-1-7-8-8 7-1 8-8ZM19 2v6m-3-3h6"/></svg><strong>AI 지시<small hidden></small></strong>';
    b.onclick=()=>open(operator());
    entry.append(b);
    if(trialRoom()){
      const note=document.createElement('small');
      note.id='teamDeskTrial';note.hidden=true;
      entry.append(note);
    }
    head.append(entry);
    displayStage();
  }
  mainSync?.();
  paintBoard(op);
  voice?.check();
  attendanceWait?.();
  showChanges(op);
  if(follow&&!busy&&dialog.open){
    const f=follow;
    const n=f.cmd.playerName;
    if(document.hidden||f.owner!==owner||Date.now()>=f.until){
      follow=null;
      status(n+' 등록 완료 · 출전 수 맞추기에서 대진을 확인하세요.');
    }else if(op.people.some(p=>key(p.n)===key(n))){
      follow=null;
      const registered=op.d.members?.[f.cmd.team]?.find(p=>p.n===n);
      if(!registered?.addedByOfficial||registered.g!==f.cmd.gender||registered.gr!==f.cmd.grade||
         (registered.a||'')!==(f.cmd.ageGroup||'')||Number(registered.l)!==f.cmd.level||
         _lateOn(n)||entryGoal(op.d)!==f.goal){
        clear(n+' 등록 후 명단 또는 경기 설정이 바뀌었습니다. 대진을 확인하세요.');
        return;
      }
      sourceRev=guard.revision(op.d);
      el('Locks').value=f.keep.join(', ');
      input.value='전원 '+f.goal+'게임 맞추기';
      followReadyAt=Date.now()+750;
      review();
      if(snapshot){
        const headline=n+' 등록 완료 · 대진 변경안\n';
        if(snapshot.plan.switchLabel&&preview.prepend)preview.prepend(headline);
        else preview.textContent=headline+preview.textContent;
        status('더 추가하려면 닫고 선수 추가를 누르세요.');
      }else status(n+' 등록 완료 · 대진 미적용\n'+el('Status').textContent,true);
    }
  }
  if(!busy&&choiceStamp&&choiceStamp.scope!==voiceScope())clear('경기가 바뀌었습니다. 다시 선택하세요.');
  if(!busy&&snapshot&&!valid(snapshot))clear('대진 또는 선수 상태가 바뀌었습니다. 내용을 다시 확인해 주세요.');
  if(queued&&!busy){
    const draft=queued;
    queued=null;
    open(op,draft);
  }
}
function receive(){
  const h=new URLSearchParams(location.hash.slice(1));
  if(!h.has('desk')&&!h.has('team'))return;
  try{queued=readDraft(location.href);}catch(err){queued={error:err.message};}
  try{history.replaceState(history.state,'',location.pathname+'?id='+encodeURIComponent(liveId));}catch(_){}
  refresh();
}
input.oninput=()=>{
  if(voice?.preservesInput()||snapshot&&input.value===snapshot.entered)return;
  trace=null;follow=null;
  if(fromLink){sourceRev=0;fromLink=false;}
  clear();
};
document.addEventListener('visibilitychange',()=>{if(document.hidden)follow=null;});
el('Locks').oninput=()=>{follow=null;voice?.check();clear();};
el('Expand').onclick=()=>{
  if(el('Expand').hidden)return;
  follow=null;voice?.cancel();
  const op=operator();
  if(busy||!op||op.id!==owner)return;
  sourceRev=guard.revision(op.d);
  input.value='출전 수 맞추기';
  review();
};
input.onkeydown=e=>{
  if(e.key!=='Enter')return;
  if(e.isComposing||e.keyCode===229)return;
  e.preventDefault();if(!e.repeat)review(true);
};
el('Review').onclick=()=>review(true);
el('Close').onclick=()=>dialog.close();
dialog.oncancel=e=>{if(busy)e.preventDefault();};
dialog.onclose=()=>{if(!dialog.open)reset();};
apply.onclick=async()=>{
  if(busy||Date.now()<followReadyAt)return;
  const last=snapshot;
  if(!valid(last))return clear('대진 또는 선수 상태가 바뀌었습니다. 내용을 다시 확인해 주세요.');
  const cmd=last.plan.command;
  const anchor=attendanceAnchor(operator(),cmd);
  const correction=!linkedDesk&&!fromLink&&!last.plan.cover&&!last.plan.followGoal&&!new URLSearchParams(location.search).has('sample')?voice?.correction?.(last.line):null;
  let offerCover=false;
  const invalidate=()=>{if(anchor){anchor.live=false;attendanceWait?.(true);}};
  if(anchor){
    document.addEventListener('visibilitychange',invalidate);
    dialog.addEventListener('close',invalidate);
  }
  const t=trace?.preview&&boardOwner===owner&&cmd.type==='team-official-substitute'&&voice?.draft()?trace:null;
  if(t){
    clockEvent('approved');
    t.command=cmd;
  }
  const controls=[input,el('Locks'),el('Expand'),el('Review'),apply,el('Close'),...changeBox.querySelectorAll('button,select:not(:disabled)')];
  if(adjusting)controls.push(...el('Bookings').querySelectorAll('button,select'));
  busy=true;
  controls.forEach(b=>b.disabled=true);

  status('서버에 확인 중…');
  try{
    const ok=await _sendTeamOfficialCommand('desk',last.plan.command,'',()=>valid(last),correction);
    if(owner!==last.owner)return;
    clear();
    if(ok){
      voice?.forget();voice?.cancel();sourceRev=guard.revision(operator()?.d||{});input.value='';
      if(last.plan.followGoal&&!document.hidden){
        followRegistration(cmd,last.plan.followGoal,last.plan.keep);
      }else status('적용 완료 · '+last.plan.title);
    }
    else status('적용을 확인하지 못했습니다. 현재 대진과 권한을 먼저 확인하세요.',true);
    if(trialRoom())clockEvent('stage',(trace?.tier?'GPT '+trace.tier+' · ':'')+(ok?'적용 완료':'적용 미확인'));
    if(ok&&t){t.confirmed=true;showTiming(t);}
    if(ok&&!follow&&dialog.open){
      if(anchor)await syncAttendance(anchor,cmd);
      if(owner===last.owner&&dialog.open&&!document.hidden){
        const confirmed=voice?.nextCommand();
        offerCover=!!(last.plan.cover&&confirmed===cmd.playerName);
        if(last.plan.cover&&!offerCover)status('지각만 적용됐습니다. 현재 대진에서 교체할 경기를 확인하세요.');
      }
    }
  }finally{
    if(anchor){
      document.removeEventListener('visibilitychange',invalidate);
      dialog.removeEventListener('close',invalidate);
    }

    busy=false;
    controls.forEach(b=>b.disabled=false);
    refresh();
    if(offerCover&&dialog.open&&!document.hidden&&owner===last.owner){
      input.value=cmd.playerName+' 대신 '+last.plan.cover+' 교체';
      followReadyAt=Date.now()+600;
      if(voice.offerText())status('지각 적용 완료 · 교체는 아직 적용되지 않았습니다.');
      else clear('지각만 적용됐습니다. 현재 대진에서 교체할 경기를 확인하세요.');
    }
  }
};
new MutationObserver(refresh).observe(root,{childList:true});
window.addEventListener('hashchange',receive);
receive();
refresh();
})();
