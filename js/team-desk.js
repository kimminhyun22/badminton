// Team LIVE accepts a single draft. Only a present operator can review and send it.
(function(){
'use strict';
const bad=msg=>{throw Error(msg);};
const key=s=>String(s||'').normalize('NFC').replace(/\s+/g,'').toLowerCase();
const name='([가-힣A-Za-z][가-힣A-Za-z0-9]{0,19})';
function parse(value){
  if(typeof value!=='string'||value.length>120||/[\r\n]/.test(value))bad('지시를 한 줄씩 입력해 주세요.');
  const line=value.normalize('NFC').trim().replace(/[.!。]$/,'').replace(/(?:해줘|해주세요|해 주세요)$/,'').trim().replace(/[ \t]+/g,' ');
  const match=s=>line.match(new RegExp('^'+s+'$'));
  const num='([1-9][0-9]{0,2}) *(?:번(?: *경기)?) *';
  let m;
  if((m=match(name+' (지각|제외|휴식|도착|복귀|지각 등록)')))
    return {kind:'late',person:m[1],late:!['도착','복귀'].includes(m[2])};
  if((m=match(num+name+'(?: 대신| →) '+name+'(?:으로|로)? (?:교체|교체 예약|예약)')))
    return {kind:'sub',num:+m[1],out:m[2],in:m[3]};
  if((m=match(num+'(청|홍)(?: *팀)? *(?:승리|승)(?: *(정정))?')))
    return {kind:'win',num:+m[1],win:m[2]==='청'?'t1':'t2',fix:!!m[3]};
  if((m=match(name+' (청|홍)(?: *팀)? (남|여)(?:성)? ([sSaAbBcCdDeE]|초심)(?:조|급)? (?:추가|신규 등록|등록)')))
    return {kind:'add',person:m[1],team:m[2]==='청'?'blue':'red',gender:m[3]==='남'?'M':'F',grade:m[4]==='초심'?'E':m[4].toUpperCase()};
  if(line.includes('예약'))bad('청홍전은 새 조를 예약하지 않습니다. 다음 경기의 번호와 교체할 두 사람을 알려 주세요.');
  bad('아래 예시처럼 한 줄로 입력하세요. 코트 번호 대신 경기 번호를 써 주세요.');
}
function invitation(origin,id,start){
  if(!/^[A-Z0-9]{6}$/.test(id)||!Number.isSafeInteger(start)||start<=0)bad('경기 정보를 다시 확인하세요.');
  const path=new URL('view.html',origin);
  path.searchParams.set('id',id);
  return '민턴LIVE 청홍전 진행을 도와줘. 한 번에 지시 하나를 아래 형식 중 하나로 바꿔 줘. 모호하면 질문해. 경기 번호는 코트 번호와 달라. 선수 이름, 청홍, 성별, 급수를 추측하지 마. 예시는 실행하지 마.\n'+
    '7번 청팀 승 / 7번 홍팀 승 정정 / 7번 김하늘 대신 이봄 교체 / 김하늘 지각 / 김하늘 도착 / 강산 홍팀 남 C 추가\n'+
    '지각은 기존 선수의 일시 제외, 도착은 복귀야. 명단 밖 선수는 이름·팀·성별·급수(S A B C D E)가 있어야 추가할 수 있어. 다음 경기 교체 예약은 경기 번호와 두 이름으로 교체 형식을 써. 다른 지시는 지원하지 않아.\n'+
    '요청이 오면 정리한 한 줄과 클릭 가능한 [지시 확인](주소) 링크를 줘. 아래 주소 끝에 그 한 줄만 UTF-8 URL 인코딩해서 붙이고 주소의 #과 &는 그대로 유지해. 다른 경기 주소는 쓰지 마. 임원이 직접 확인해야 적용되니 완료했다고 말하지 마.\n'+path.href+'#team='+start+'&desk=';
}
function readDraft(url){
  const u=new URL(url),h=new URLSearchParams(u.hash.slice(1));
  if(!h.has('desk')&&!h.has('team'))return null;
  if(u.hash.length>1500||!/^\?id=[A-Z0-9]{6}(?:&utm_source=chatgpt\.com)?$/i.test(u.search)||[...h.keys()].length!==2||
      !/^\d{10,15}$/.test(h.get('team')||'')||!h.get('desk')||h.get('desk').length>120)bad('팀전 지시 링크를 다시 받아 주세요.');
  return {start:Number(h.get('team')),line:h.get('desk')};
}
function player(people,query){
  const rows=people.filter(p=>key(p.n)===key(query));
  if(rows.length!==1)bad(rows.length?'동명이인입니다. 명단에서 직접 확인하세요.':'해당 선수가 없습니다. 신규 등록은 이름·팀·성별·급수가 필요합니다.');
  return rows[0];
}
function plan(line,ctx){
  const cmd=parse(line),{people,matches,rounds,late,options,started,label}=ctx;
  const target=q=>player(people,q);
  const identity=p=>[p.n,p.id||p.memberId||'',p.team];
  if(cmd.kind==='add'){
    if(people.some(p=>key(p.n)===key(cmd.person)))bad('이미 명단에 있는 선수입니다. 지각을 해제하려면 이름 뒤에 도착을 입력하세요.');
    const {team,grade,gender,person}=cmd;
    const level={S:7,A:6,B:5,C:4,D:3,E:2}[grade]-(gender==='F'?1:0);
    return {title:person+' · '+label(team)+' 명단 추가',note:(gender==='F'?'여':'남')+' · '+(grade==='E'?'초심':grade+'조')+' · 이번 팀전만 등록합니다. 출전하려면 경기에서 교체해 주세요.',
      command:{type:'team-official-roster',action:'add',playerName:person,team,gender,grade,level}};
  }
  if(cmd.kind==='late'){
    const p=target(cmd.person);
    if(late(p.n)===cmd.late)bad(cmd.late?'이미 제외된 선수입니다.':'이미 출전 가능한 선수입니다.');
    return {title:p.n+(cmd.late?' · 지각으로 일시 제외':' · 도착 확인 및 복귀'),person:identity(p),
      note:cmd.late?'이미 배정된 경기는 유지됩니다. 필요하면 교체해 주세요.':'다시 교체 후보에 포함됩니다. 기존 대진은 유지합니다.',
      command:{type:'team-official-late',playerName:p.n,late:cmd.late}};
  }
  const hits=matches.filter(m=>Number(m.num)===cmd.num);
  if(hits.length!==1||hits[0].voided)bad('진행할 경기 번호를 확인하세요.');
  const m=hits[0],round=Number(m.round);
  const place=round+'라운드 · '+m.court+'코트 · '+cmd.num+'번 경기';
  const sides=[...m.t1,...m.t2].map(n=>identity(target(n)));
  const info={place,sides,round};
  if(cmd.kind==='win'){
    const before=String(m.win||'');
    if(before===cmd.win)bad('이미 같은 결과가 입력됐습니다.');
    if(!before&&round!==rounds[0])bad('현재 라운드 경기만 승패를 입력할 수 있습니다.');
    if(before&&!cmd.fix)bad('결과가 있는 경기입니다. 바꾸려면 지시 끝에 정정을 붙여 주세요.');
    if(!before&&cmd.fix)bad('정정할 결과가 없습니다. 승패를 먼저 입력하세요.');
    const side=v=>label(v==='t1'?'blue':'red')+' 승';
    return {...info,title:before?side(before)+' → '+side(cmd.win)+' 정정':side(cmd.win)+' 입력',
      note:m.t1.join(' · ')+' 대 '+m.t2.join(' · '),command:{type:'team-official-result',matchNum:cmd.num,win:cmd.win,expectedWin:before}};
  }
  if(m.win||!rounds.includes(round))bad('현재와 다음 라운드에서 아직 끝나지 않은 경기만 교체합니다.');
  const out=target(cmd.out);
  const incoming=target(people.some(p=>key(p.n)===key(cmd.in))?cmd.in:cmd.in.replace(/(?:으로|로)$/,''));
  if(![...m.t1,...m.t2].includes(out.n))bad('빠질 선수가 해당 경기에 없습니다.');
  if(late(incoming.n))bad('제외된 선수입니다. 도착을 먼저 확인하세요.');
  const candidates=options(m,out.n).filter(c=>c.name===incoming.n);
  if(candidates.length!==1)bad('이 라운드에 이미 출전하거나 교체할 수 없는 선수입니다.');
  const c=candidates[0],underway=started(m),marks=[];
  if(c.crossTeam)marks.push('상대 팀 선수 투입');
  if(c.formatChanged)marks.push('종목 변경 → '+c.predictedType);
  if(underway)marks.push('이미 시작한 경기');
  if(c.ratingsKnown){
    const mark=n=>n>0?'+'+n.toFixed(2):n.toFixed(2);
    marks.push('교체 팀 전력 차  합계 '+mark(c.rawBalance)+' · 파트너 보정 '+mark(c.adjustedBalance));
    if(!c.allowed)marks.push('권장 전력 차 초과');
  }else marks.push('전력 차 확인 불가');
  return {...info,title:out.n+' → '+incoming.n+' 교체',note:marks.join('\n'),person:identity(incoming),
    warning:!!(c.crossTeam||c.formatChanged||underway||!c.ratingsKnown||!c.allowed||c.rawBalance>.05||c.adjustedBalance>.05),
    command:{type:'team-official-substitute',matchNum:cmd.num,outName:out.n,inName:incoming.n,
      allowCrossTeam:!!c.crossTeam,allowStarted:underway,expectedT1:[...m.t1],expectedT2:[...m.t2]}};
}
if(typeof module==='object'&&module.exports){module.exports={parse,plan,readDraft,invitation};return;}

const el=s=>document.getElementById('teamDesk'+s);
const dialog=el(''),input=el('Input'),preview=el('Preview'),apply=el('Apply');
const root=document.getElementById('content');
if(!root||!dialog)return;
let queued=null,owner='',snapshot=null,busy=false;

function operator(){
  const d=window._lastLiveData;
  if(!d||!_isTeamLiveData(d)||!_usesFixedTeams(d)||_liveFinished(d)||!_canFixResult(d))return null;
  const start=Number(d.matchStartedAt||d.createdAt),v=_viewerInfo(d);
  if(!v||!v.n||!Number.isSafeInteger(start)||start<=0||Date.now()>=Number(d.expiresAt||start+48*3600000))return null;
  const people=_fieldMembers(d);
  if(people.filter(p=>key(p.n)===key(v.n)).length!==1)return null;
  return {d,v,people,start,id:JSON.stringify([liveId,start,v.id||v.memberId,v.n])};
}
function status(msg,error=false){
  el('Status').textContent=msg;
  el('Status').classList.toggle('error',error);
}
function clear(msg=''){
  snapshot=null;
  preview.hidden=apply.hidden=true;
  preview.textContent='';
  status(msg,!!msg);
}
function reset(){
  owner='';
  clear();
  input.value=el('Copy').value='';
  el('Copy').hidden=true;
}
function build(){
  const op=operator();
  if(!op||op.id!==owner||!dialog.open)bad('운영진과 경기를 다시 확인해 주세요.');
  if(navigator.onLine===false)bad('인터넷 연결을 확인해 주세요.');
  const {d,people}=op;
  let line=input.value.trim();
  if(/^https?:\/\//i.test(line)){
    const url=new URL(line),draft=readDraft(line);
    if(!draft||url.origin!==location.origin||url.pathname!==location.pathname||
      url.searchParams.get('id')!==liveId||draft.start!==op.start)bad('다른 팀전의 링크입니다.');
    line=draft.line;
  }
  return {owner,line,plan:plan(line,{people,matches:d.matches||[],rounds:_swappableRounds(d),
    late:_lateOn,options:(m,n)=>_substituteCandidates(d,m,n),started:m=>_isMatchUnderway(d,m),label:t=>liveTeamLabel(d,t)})};
}
function valid(last){
  try{return !!last&&last===snapshot&&JSON.stringify(last)===JSON.stringify(build());}
  catch(_){return false;}
}
function review(){
  if(busy)return;
  clear();
  try{
    snapshot=build();
    const p=snapshot.plan;
    preview.textContent=[p.place,p.title,p.note].filter(Boolean).join('\n');
    preview.classList.toggle('warn',!!p.warning);
    apply.classList.toggle('warn',!!p.warning);
    apply.textContent=p.warning?'주의사항 확인 후 교체':'확인하고 적용';
    preview.hidden=apply.hidden=false;
    input.blur();
    apply.scrollIntoView({block:'nearest'});
  }catch(err){clear(err.message);}
}
function open(op,draft){
  if(busy||!op)return;
  reset();
  owner=op.id;
  el('Owner').textContent=op.v.n+' · '+(op.d.title||'청홍전')+' · '+liveId;
  if(!dialog.open)dialog.showModal();
  if(!draft)return;
  if(draft.error||draft.start!==op.start)return clear(draft.error||'다른 팀전의 지시입니다. 연결 문구를 다시 복사하세요.');
  input.value=draft.line;
  review();
}
function refresh(){
  const op=operator(),d=window._lastLiveData,head=root.querySelector('.team-official-overview-head');
  if(dialog.open&&(!op||op.id!==owner||!head)){dialog.close();reset();}
  if(!op||!head){
    el('Open')?.remove();
    if(d&&_viewerInfo(d))queued=null;
    return;
  }
  if(!el('Open')){
    const b=document.createElement('button');
    b.type='button';
    b.id='teamDeskOpen';
    b.innerHTML='<strong>간편 지시</strong><span>GPT · 피클 ›</span>';
    b.onclick=()=>open(operator());
    head.after(b);
  }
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
input.oninput=()=>clear();
input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();review();}};
el('Review').onclick=review;
el('Close').onclick=()=>dialog.close();
dialog.oncancel=e=>{if(busy)e.preventDefault();};
dialog.onclose=()=>{if(!dialog.open)reset();};
el('Prompt').onclick=async()=>{
  const op=operator();
  if(!op||op.id!==owner||busy)return;
  const text=invitation(location.href,liveId,op.start);
  try{
    await navigator.clipboard.writeText(text);
    if(owner===op.id)status('복사했습니다. GPT 또는 피클 채팅에 붙여넣으세요.');
  }catch(_){
    if(owner!==op.id)return;
    const field=el('Copy');
    field.hidden=false;
    field.value=text;
    field.select();
    status('선택된 연결 문구를 길게 눌러 복사하세요.');
  }
};
apply.onclick=async()=>{
  if(busy)return;
  const last=snapshot;
  if(!valid(last))return clear('대진 또는 선수 상태가 바뀌었습니다. 내용을 다시 확인해 주세요.');
  const controls=[input,el('Review'),apply,el('Close'),el('Prompt')];
  busy=true;
  controls.forEach(b=>b.disabled=true);
  status('서버에 확인 중…');
  try{
    const ok=await _sendTeamOfficialCommand('desk',last.plan.command,'',()=>valid(last));
    if(owner!==last.owner)return;
    clear();
    if(ok){input.value='';status('적용 완료 · '+last.plan.title);}
    else status('적용을 확인하지 못했습니다. 현재 대진과 권한을 먼저 확인하세요.',true);
  }finally{
    busy=false;
    controls.forEach(b=>b.disabled=false);
    refresh();
  }
};
new MutationObserver(refresh).observe(root,{childList:true});
window.addEventListener('hashchange',receive);
receive();
refresh();
})();
