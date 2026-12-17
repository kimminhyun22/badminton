// One explicit doubles fixture. Both the preview and the server rebuild the
// fixture from the live board, never from supplied match numbers or results.
(function(root){
'use strict';
const common=typeof module==='object'&&module.exports;
const expansion=common?require('./team-expand'):root.TeamExpand;
const field=common?require('./team-field-substitution'):root.TeamFieldSubstitution;
const fail=message=>{throw Error(message);};
function describe({num,round,court,t1,t2}){
  const place=round+'라운드 · '+court+'코트 · '+num+'번 경기';
  const title='청팀 '+t1.join(' · ')+' 대 홍팀 '+t2.join(' · ');
  return {place,title};
}
function plan(d,input){
  if(!Array.isArray(input)||input.length!==4||new Set(input).size!==4||
     !input.every(n=>typeof n==='string'&&n.trim()))fail('예약할 선수 네 명을 중복 없이 지정하세요.');
  const {rows,players,all,pins,delayed,current,goal,courts,last}=expansion.inspect(d,{reservation:true});
  // Mirror the admin's adoption checks, including the players on voided
  // matches. An incompatible snapshot must not create a server-only fixture.
  const prior=d.expansion;
  if((prior&&(prior.v!==1||prior.matchStartedAt!==d.matchStartedAt||!Number.isSafeInteger(prior.revision)||
      prior.revision<1||!Number.isSafeInteger(prior.baseCount)||prior.baseCount<1||prior.baseCount>rows.length))||
     !Array.isArray(d.rosterEdits||[])||rows.some(m=>!Array.isArray(m.t1)||!Array.isArray(m.t2)||
       !['남복','여복','혼복','보정','종목 미확인'].includes(m.type)||[...m.t1,...m.t2].some(n=>!players.has(n))))
    fail('대진표와 명단이 맞지 않습니다. 관리자에서 최신 팀전을 다시 게시하세요.');
  if(rows.length>=512)fail('대진표에 경기를 더 추가할 수 없습니다.');
  const picks=input.map(n=>players.get(n));
  if(picks.some(x=>!x))fail('오늘 참가 명단에 있는 선수 네 명을 지정하세요.');
  const away=picks.filter(x=>x.out);
  if(away.length)fail(away.map(x=>x.n).join(' · ')+' 님은 지각 또는 제외 상태입니다. 도착을 먼저 확인하세요.');
  if(picks[0].i!==picks[1].i||picks[2].i!==picks[3].i||picks[0].i===picks[2].i)
    fail('청팀 두 명 대 홍팀 두 명으로 편을 나눠 지정하세요.');
  const t1=picks.filter(x=>x.i===0).map(x=>x.n),t2=picks.filter(x=>x.i===1).map(x=>x.n);
  const names=[...t1,...t2],num=rows.length+1;
  const duplicate=rows.find(m=>!m.win&&!m.voided&&[...m.t1,...m.t2].every(n=>names.includes(n)));
  if(duplicate)fail('같은 네 명이 이미 '+duplicate.num+'번 경기에 배정돼 있습니다.');
  // Append after the last occupied court only if that round is still in
  // the future and none of the four players is already booked there.
  const tail=rows.filter(m=>m.round===last);
  const nextCourt=Math.max(...tail.map(m=>m.court))+1;
  const fits=last>current&&nextCourt<=courts&&!tail.some(m=>m.win||m.startAt||m.winAt||m.voided)
    &&!picks.some(x=>x.games.includes(last));
  const round=fits?last:last+1,court=fits?nextCourt:1,slot=round+'_'+court;
  if(round>512||d.resultInputs?.[slot]||d.resultConflicts?.[slot])fail('마지막 라운드의 코트와 경기 기록을 확인하세요.');
  const member=n=>players.get(n).p,grade=n=>member(n).gr||member(n).grade||'';
  const match={num,round,court,t1,t2,t1g:t1.map(grade),t2g:t2.map(grade),isFiller:false};
  const balance=field.assess(match,t1[0],member(t1[0]),member,expansion.rating);
  match.type=balance.predictedType||'종목 미확인';
  const key=expansion.fingerprint(['reserve',d.matchStartedAt,d.expansion?.revision||0,current,goal,courts,d.pointSystem,pins,
    all.map(x=>[x.n,x.p.id,x.i,x.value,grade(x.n),x.p.g||x.p.gender,x.out,x.special]),
    rows.map(m=>[m.num,m.round,m.court,m.t1,m.t2,!!m.voided,m.win||'',m.startAt||0,m.winAt||0]),match]);
  const {place,title}=describe(match);
  const counts=names.map(n=>players.get(n).games.length);
  const changes=new Set(counts).size===1?'네 명 모두 '+counts[0]+' → '+(counts[0]+1)+'게임':
    names.map((n,i)=>n+' '+counts[i]+'→'+(counts[i]+1)).join(' · ')+'게임';
  const minutes=({15:9,21:12,25:15})[d.pointSystem];
  const time=fits?'라운드 연장 없음':minutes?'약 '+minutes+'분 연장':'1라운드 연장';
  const lines=[match.type+' 1경기 추가 · 청홍전 승수에 포함 · '+time,changes+' (목표 '+goal+'게임)'];
  const consecutive=names.filter(n=>players.get(n).games.includes(round-1));
  if(consecutive.length)lines.push('연속 출전 '+consecutive.join(' · '));
  if(balance.ratingsKnown)lines.push('보정 전력 차 '+balance.adjustedGap.toFixed(2)+'점'+(balance.allowed?'':' · 전력 차가 큽니다.'));
  lines.push('기존 경기는 유지하고 재조정 시 이 경기를 고정합니다.');
  return {command:{type:'team-official-reserve',names,expected:key},place,title,note:lines.join('\n'),
    key,match,fixture:fixtureKey(match,names.map(n=>member(n).id)),pins:[...pins,num],delayed:[...delayed]};
}
// Automatic additions can also be pinned. A pin alone is never evidence that
// the operator reserved this game. Match the actual reservation log, including
// the original sides, and never infer a reservation after its log rotated out.
function cancellations(d){
  const e=d?.expansion;
  if(!e||e.v!==1||e.matchStartedAt!==d.matchStartedAt||!Number.isSafeInteger(e.baseCount)||e.baseCount<1||
     !Number.isSafeInteger(e.revision)||e.revision<1||!Number.isSafeInteger(e.revision+1)||!Number.isSafeInteger(e.at)||
     !Array.isArray(e.locked)||!Array.isArray(d.officialLog)||
     !Array.isArray(d.resultEdits||[])||!Array.isArray(d.substitutions||[])||d.paused)return [];
  let checked;
  try{checked=expansion.inspect(d,{reservation:true});}catch{return [];}
  const {rows,current,players,pins}=checked;
  const touched=new Set([...(d.resultEdits||[]),...(d.substitutions||[])].map(r=>Number(r?.matchNum)));
  const options=[];
  for(const num of pins){
    const m=rows.find(row=>row.num===num);
    if(!m||num<=e.baseCount||m.round<=current||m.win||m.winAt||m.startAt||m.startedAt||m.voided||m.reservationCancelledAt||
       m.completedAt||m.cancelledAt||m.endedAt||m.status&&!['waiting','queued','scheduled','pending','대기'].includes(m.status)||
       m.locked||m.event||m.fixed||m.isEvent||touched.has(num)||!Array.isArray(m.t1)||!Array.isArray(m.t2))continue;
    const slot=m.round+'_'+m.court;
    if(d.resultInputs?.[slot]||d.resultConflicts?.[slot])continue;
    const names=[...m.t1,...m.t2];
    if(names.some((n,i)=>typeof n!=='string'||players.get(n)?.i!==Math.floor(i/2)))continue;
    const {place,title}=describe(m);
    const entries=d.officialLog.filter(x=>x?.type==='reserve'&&x.label===place+' 예약 · '+title);
    if(entries.length!==1)continue;
    const r=entries[0];
    if(!r.by||!Number.isSafeInteger(r.at)||r.at<d.matchStartedAt||r.at>e.at)continue;
    const ids=names.map(n=>players.get(n).p.id);
    // Newer log records also bind the member IDs. On an older board the
    // original text is usable only with unambiguous name separators.
    if(r.fixture!==undefined ? r.fixture!==fixtureKey(m,ids) : names.some(n=>/ · | 대 홍팀 /.test(n)))continue;
    const expected=expansion.fingerprint(['cancel-reserve',d.matchStartedAt,e.revision,current,num,m.round,m.court,
      names,ids,m.type,r.by,r.at]);
    options.push({num,label:place+' · '+title,command:{type:'team-official-reserve-cancel',matchNum:num,names,expected}});
  }
  return options;
}
function fixtureKey(m,ids){
  return expansion.fingerprint([m.num,m.round,m.court,m.type,m.t1,m.t2,ids]);
}
const api={plan,cancellations};
if(common)module.exports=api;else root.TeamReserve=api;
})(typeof globalThis==='object'?globalThis:this);
