(function(){
'use strict';
function parse(text){
  const line=text.normalize('NFC').trim().replace(/[.!。]$/,'').replace(/(?:해줘|해주세요|해 주세요)$/,'').trim();
  const name='([가-힣A-Za-z0-9]{2,20})';
  const match=pattern=>line.match(new RegExp('^'+pattern+'$'));
  let m;
  if((m=match('(?:([1-9][0-9]?)순위 )?대기 대진 다시 짜기')))return {kind:'regenerate',num:Number(m[1]||0),names:[]};
  if((m=match(name+' (도착|지각 등록|참가 등록|휴식|복귀)')))return {kind:m[2],names:[m[1]]};
  if((m=match(name+'(?:와|과)? '+name+' (?:같은 편 |파트너 )?예약')))return {kind:'예약',names:m.slice(1)};
  if((m=match(name+' '+name+' (?:대|vs) '+name+' '+name+' 예약')))return {kind:'편성',names:m.slice(1)};
  if((m=match('([1-9][0-9]?) *(코트|순위) '+name+'(?: 대신| →)? '+name+'(?:으로|로)? 교체'))){
    return {kind:m[2],num:Number(m[1]),names:m.slice(3)};
  }
  throw Error('예시처럼 한 줄에 한 가지를 입력해 주세요. 교체는 나갈 사람을 먼저 적습니다.');
}
function one(list,name){
  const matches=list.filter(p=>p.name===name);
  if(matches.length!==1)throw Error(name+(matches.length?' 동명이인이 있습니다. 기존 메뉴에서 선택하세요.':' 선수를 대상 명단에서 찾지 못했습니다.'));
  return matches[0];
}
function plan(text,state,players,arrivals){
  if(!state||state.blocked)throw Error(state?.blocked||'운영진 권한과 운동 상태를 확인하세요.');
  const cmd=parse(text),{kind,names,num}=cmd;
  if(kind==='regenerate'){
    if(!state.actor.isClubOfficial)throw Error('대기 대진은 정식 클럽 임원만 다시 짤 수 있어요.');
    const choices=[];
    state.next.forEach((q,i)=>{
      const rank=i+1;
      if(num&&num!==rank)return;
      const id=String(q.queueId||q.id||'');
      if(!id||q.reservationId||q.partnerReservationId||q.manualComposed||q.locked||q.fixed||q.pinned||
        q.restPass||q.profileKeptLineup||q.notifiedAt||q.yieldedAt||q.pendingYield||q.expected)return;
      const ids=[...(q.t1Ids||[]),...(q.t2Ids||[])];
      if(q.t1Ids?.length!==2||q.t2Ids?.length!==2||new Set(ids).size!==4||
         q.playerIds?.length!==4||!ids.every(p=>p&&q.playerIds.includes(p))||
         state.next.filter(row=>String(row.queueId||row.id||'')===id).length!==1)return;
      choices.push({rank,id,q});
    });
    if(num>state.next.length)throw Error('현재 대기 순위를 확인하세요.');
    if(!choices.length)throw Error('다시 짤 자동 대진이 없습니다. 예약·고정·보류된 경기는 유지합니다.');
    return {kind,actor:state.actor.id,choices};
  }
  const arrival=['도착','지각 등록','참가 등록'].includes(kind);
  if(new Set(names).size!==names.length)throw Error('서로 다른 선수를 지정하세요.');
  const people=names.map(n=>one(arrival?arrivals:players,n));
  if(arrival){
    const same=players.filter(p=>p.name===names[0]),candidate=people[0];
    if(same.length>1||same.length&&(candidate.kind==='roster'||candidate.playerId!=null&&String(candidate.playerId)!==String(same[0].id)))throw Error('동명이인을 확인하세요.');
  }
  const ids=people.map(p=>p.id);
  const args={kind,ids,actor:state.actor.id,key:people[0].candidateKey};
  if(kind==='코트'||kind==='순위'){
    const m=kind==='코트'?state.active.find(m=>Number(m.court)===num):state.next[num-1];
    if(!m||![...(m.t1Ids||[]),...(m.t2Ids||[])].includes(ids[0]))throw Error('해당 대진의 교체 대상과 순서를 확인하세요.');
    args.match=m;
  }
  return args;
}
function ready(q,available){return !q.restPass&&available(q);}
function scopedArrivals(rows,club){
  return rows.filter(p=>p.kind!=='roster'||!club||String(p.club||'')===club);
}
function deskLink(base,id,sample,game){
  const u=new URL(base.pathname,base.origin);
  if(sample)u.search='?sample=1&player=s1';
  else u.searchParams.set('id',id);
  if(/^C[0-9a-f]{32}$/.test(id)){
    if(!game?.actor||game.gameId!==id||!game.gameDate||!game.scope)throw Error('현재 게임의 임원으로 다시 연결하세요.');
    // This tag is only a check against an old chat, never an account credential.
    u.searchParams.set('round',game.gameDate);
  }
  return u.href;
}
function validDesk(base,id,game){
  const params=new URLSearchParams(base.search);
  if(!/^C[0-9a-f]{32}$/.test(id))return !params.has('round');
  return game?.gameId===id&&!!game.actor&&!!game.scope&&params.get('id')===id&&
    (!params.has('round')||params.get('round')===game.gameDate);
}
if(typeof module!=='undefined'){module.exports={plan,parse,ready,deskLink,validDesk,scopedArrivals};return;}
const el=id=>document.getElementById(id);
const board=el('fieldBoard'),dialog=el('fieldDialog'),input=el('fieldInput');
let connected=false,owner='',busy=false,lock,opening,openedScope;
const lineup=()=>JSON.stringify([session.event.active,eventNextList()].map(a=>(a||[]).map(m=>[m.id,m.queueId,m.court,m.t1Ids,m.t2Ids])));
// An edited link may be reviewed like typed text, but never teaches the club.
let fromLink=false,linkedDesk=false;
let draft=new URLSearchParams(location.hash.slice(1)).get('desk');
if(draft)history.replaceState(null,'',location.pathname+location.search);
function offer(){
  if(!draft||!officialTaskState()||board.open||dialog.open)return;
  if(!validDesk(location,checkinId,window.clubCheckin)){
    draft=null;toast('이전 게임의 지시입니다. 현재 경기에서 다시 입력하세요.');return;
  }
  // An external draft is for review. Don't summon the keyboard on link open.
  if(!openDesk(false))return;
  fromLink=linkedDesk=true;input.value=draft;draft=null;
}
window.addEventListener('hashchange',()=>{
  draft=new URLSearchParams(location.hash.slice(1)).get('desk');
  if(draft){history.replaceState(null,'',location.pathname+location.search);offer();}
});
const online=()=>isSampleMode()||(connected&&navigator.onLine!==false);
function refresh(){
  if(!board.open&&!dialog.open)return;
  const state=officialTaskState();
  if(!state||state.actor.id!==owner||sessionExpired()||(dialog.open&&openedScope!==window.clubCheckin?.scope)){
    input.value='';board.close();dialog.close();return;
  }
  voice?.check();
  if(!board.open)return;
  const blocked=!online()?'연결 끊김 · 마지막 대진':state.blocked;
  el('fieldStatus').textContent=blocked|| (isSampleMode()?'연습 중':'실시간')+' · '+new Date().toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'});
  el('fieldCall').disabled=!!blocked;
  el('fieldBoardMic').disabled=busy||!!blocked;
  const line=(label,m)=>{
    const row=document.createElement('div');
    for(const t of [label,m?m.t1.join(' · '):'비어 있음',m?'대':'',m?m.t2.join(' · '):'']){
      const span=document.createElement('span');span.textContent=t;row.append(span);
    }
    return row;
  };
  el('fieldNow').replaceChildren(...eventCourtRows(session.event).map(x=>line(x.court+'코트',x.match)));
  const list=state.next.map((q,i)=>line((i+1)+'번 '+(q.restPass?'보류':ready(q,officialQueueReadyForHandoff)?'준비':'대기'),q));
  el('fieldNext').replaceChildren(...(list.length?list:['다음 대진을 기다리고 있습니다.']));
}
function speak(){
  const state=officialTaskState();
  if(!online()||!state||state.actor.id!==owner||state.blocked||sessionExpired())return refresh();
  const i=state.next.findIndex(q=>ready(q,officialQueueReadyForHandoff));
  const q=state.next[i];
  if(!q||!window.speechSynthesis){el('fieldStatus').textContent=q?'음성 미지원 · 직접 호명해 주세요':'지금 준비 가능한 대진이 없습니다';return;}
  const phrase=(i+1)+'번 대진, '+[...q.t1,...q.t2].join(', ')+', 준비해 주세요.';
  const voice=new SpeechSynthesisUtterance(phrase);voice.lang='ko-KR';voice.rate=.88;
  speechSynthesis.cancel();speechSynthesis.speak(voice);
}
async function wake(){
  if(board.open&&!document.hidden&&!lock)try{lock=await navigator.wakeLock.request('screen');lock.addEventListener('release',()=>lock=null);}catch{}
}
el('fieldOpen').onclick=()=>{const s=officialTaskState();if(!s)return;owner=s.actor.id;board.showModal();refresh();wake();};
board.onclose=()=>{lock?.release();window.speechSynthesis?.cancel();};
document.addEventListener('visibilitychange',()=>{refresh();wake();});
el('fieldCall').onclick=speak;
const arrivalRows=()=>scopedArrivals(officialArrivalPlayers(),officialPrimaryClub());
const voiceNames=()=>{
  const seen=new Set(session.players.map(p=>String(p.id)));
  return [...session.players,...arrivalRows().filter(c=>!c.playerId||!seen.has(String(c.playerId)))].map(p=>p.name);
};
const reviewButton=el('fieldReview'),preview=el('fieldPlan');
let redraw=null;
function clearPreview(){
  redraw=null;
  preview.hidden=true;preview.textContent='';
  reviewButton.hidden=input.closest('[data-voice-editor]').hidden;
}
// A redraw is a request for one alternative. Only the server can compute it.
// Keep the confirmed queue identity and both teams, never just a moving rank.
function redrawState(){
  const state=officialTaskState();
  if(!dialog.open||fromLink||!online()||sessionExpired()||!state||state.actor.id!==owner||
    !officialActor(owner)?.isClubOfficial||!validDesk(location,checkinId,window.clubCheckin)||
    openedScope!==window.clubCheckin?.scope)throw Error('현재 경기와 임원 권한을 다시 확인하세요.');
  if(isSampleMode()||!officialServerReady()||session.capabilities?.officialQueueCardOpsV1!==true)
    throw Error('실시간 임원 연결에서 대기 대진을 다시 짤 수 있습니다.');
  if(session.event.finishMode)throw Error('마무리 중에는 대기 대진을 다시 짤 수 없습니다.');
  if(opening!==lineup())throw Error('대진이 바뀌었습니다. 닫고 새 대진에서 다시 확인하세요.');
  const {choices}=plan(input.value,state);
  const signature=JSON.stringify([owner,input.value,session.serverRevision,session.updatedAt,choices.map(({id,rank})=>[id,rank])]);
  return {signature,choices};
}
function previewRedraw(){
  const view=redrawState();
  redraw=view;
  preview.textContent='다시 짤 대기 경기 하나를 선택하세요. 예약·고정·보류 경기는 유지하고 대안이 없으면 그대로 둡니다.';
  for(const {rank,id,q} of view.choices){
    const button=document.createElement('button');
    button.type='button';
    button.textContent=rank+'순위 · '+teamNames(q);
    button.onclick=async()=>{
      if(busy||redraw!==view)return;
      let sending=false;
      const verify=()=>{
        voice?.checkInput();
        if(redraw!==view||view.signature!==redrawState().signature||
          officialRequests.some(r=>r.queueId===id&&officialRequestPending(r)))
          throw Error('대기 대진이 바뀌었습니다. 다시 확인하세요.');
      };
      try{
        verify();
        await sendOfficialQueueRegenerate(owner,id,{rank,beforeSend(){
          verify();
          sending=true;showBusy(true);voice?.forget();dialog.close();
        }});
      }catch(error){
        if(redraw===view){clearPreview();el('fieldError').textContent=error.message;}
      }finally{if(sending)showBusy(false);}
    };
    preview.append(button);
  }
  preview.hidden=false;
  preview.scrollIntoView?.({block:'nearest'});
}
// The same player can be on court and in the queue. Let the operator
// choose between real, replaceable slots rather than guessing the location.
function locationChoices(text){
  if(fromLink||busy||/코트|순위|대기|번|라운드|첫|다음|이번/.test(text)||!/대신|빼고|교체|바꿔|자리에|대타/.test(text))return [];
  const state=officialTaskState();
  if(!state||state.blocked||owner!==state.actor.id)return [];
  let pair;
  try{pair=parse(window.VoiceIntents.interpret('1코트 '+text,'daily',voiceNames()));}catch{return [];}
  if(pair.kind!=='코트')return [];
  const [out,incoming]=pair.names.map(n=>one(session.players,n));
  const choices=[];
  function add(m,slot,active){
    const ids=[...(m.t1Ids||[]),...(m.t2Ids||[])];
    if(!ids.includes(out.id)||ids.includes(incoming.id)||(!active&&(m.reservationId||m.restPass)))return;
    const candidates=active?officialActiveReplaceCandidates(m):null;
    const pool=active?[...candidates.waiting,...candidates.others]:officialQueueCandidatePool(m.playerIds||ids);
    const replacement=pool.find(p=>p.id===incoming.id);
    if(!replacement)return;
    const sentence=slot+' '+out.name+' 대신 '+incoming.name+' 교체';
    choices.push({line:slot+' · '+out.name+' → '+incoming.name+(replacement.swap?' · 맞교환':''),sentence,target:true,
      question:'현재 대진에서 교체할 자리를 선택하세요.'});
  }
  state.active.forEach(m=>add(m,m.court+'코트',true));
  state.next.forEach((m,i)=>add(m,(i+1)+'순위',false));
  if(!choices.length)throw Error('현재 경기와 대기 순서에서 교체할 자리가 없습니다.');
  return choices;
}
const intentKind={예약:'pair',편성:'doubles',코트:'court',순위:'queue',휴식:'rest',복귀:'resume',도착:'arrival','지각 등록':'arrival','참가 등록':'arrival'};
function rememberDraft(){
  if(fromLink)return;
  const cmd=parse(input.value);
  voice?.remember(intentKind[cmd.kind],cmd.names,cmd.num||0);
}
function correctionFor(kind){
  if(linkedDesk||isSampleMode())return;
  const {hash,kind:action,ticket}=voice?.correction?.(input.value)||{};
  if(intentKind[kind]===action&&typeof hash==='string'&&/^[0-9a-f]{64}$/.test(hash)&&
      typeof ticket==='string'&&/^\d{13}\.[0-9a-f]{64}$/.test(ticket))return {hash,kind:action,ticket};
}
const voice=window.VoiceDesk?.mount({
  dialog,input,mode:'daily',names:voiceNames,context:locationChoices,
  live(){
    const s=officialTaskState();
    if(!s||s.actor.id!==owner)return [];
    return [...s.active.map(m=>[m.court+'코트 진행',m]),...s.next.map((m,i)=>[(i+1)+'순위 '+(m.restPass?'보류':'대기'),m])];
  },
  onWriting(open){reviewButton.hidden=!open&&preview.hidden;},
  scope(){
    const state=officialTaskState();
    return !busy&&state&&!state.blocked&&state.actor.id===owner&&online()&&!sessionExpired()&&
      openedScope===window.clubCheckin?.scope&&validDesk(location,checkinId,window.clubCheckin)&&
      JSON.stringify([checkinId,openedScope,owner,session.serverRevision,lineup(),session.players.map(p=>[p.id,p.name,p.status]),arrivalRows().map(p=>[p.candidateKey,p.playerId,p.name])]);
  },
  async cloud(text,valid,prior,task){
    if(isSampleMode())return {blocked:true,message:'연습에서는 기기에서만 해석합니다.'};
    if(fromLink||!valid()||!officialServerReady()||!officialActor(owner))return {blocked:true,message:'현재 게임의 연결과 임원 권한을 확인하세요.'};
    if(window.clubCheckin)return window.clubCheckin.interpret(text,prior,!linkedDesk,task);
    if(!/^D[A-Z2-9]{7}$/.test(checkinId)||!officialGrantToken)return {blocked:true,message:'GPT 전송 전 임원 권한을 확인하지 못했어요. 다시 로그인해 주세요.'};
    const call=firebase.functions().httpsCallable('interpretVoiceDesk',{timeout:18000});
    return (await call({mode:'daily',gameId:checkinId,actorId:owner,grantToken:officialGrantToken,text,...(task?{task}:{}),...(prior?.length?{prior}:{}),...(!linkedDesk?{learning:true}:{})})).data;
  },
  validate({line,locks,followGoal}){
    if(locks.length||followGoal)throw Error('자유운동에서 지원하지 않는 지시입니다.');
    return parse(line).names;
  },
  reset(){fromLink=false;el('fieldError').textContent='';clearPreview();},
  review(){
    const cmd=plan(input.value,officialTaskState(),session.players,arrivalRows());
    if(cmd.kind==='regenerate')return previewRedraw();
    rememberDraft();
    preview.textContent=input.value;
    preview.hidden=false;reviewButton.hidden=false;
    reviewButton.scrollIntoView({block:'nearest'});
  }
});
function showBusy(value){
  busy=value;
  for(const b of [el('fieldCommand'),el('fieldBoardMic')]){
    b.disabled=value;
    b.setAttribute('aria-busy',String(value));
    if(b.lastChild?.nodeType===3)b.lastChild.textContent=value?'반영 중…':'AI 지시';
  }
  if(!busy&&board.open)refresh();
}
function openDesk(focus){
  if(busy)return;
  voice?.forget();voice?.cancel();
  const state=officialTaskState();if(!state)return;
  fromLink=linkedDesk=false;owner=state.actor.id;opening=lineup();openedScope=window.clubCheckin?.scope;input.value='';
  el('fieldError').textContent=window.clubCheckin?.gameDate?window.clubCheckin.gameDate+' · '+session.arrivalClub+' · 이 게임에 적용합니다.':'';if(!dialog.open)dialog.showModal();
  dialog.querySelectorAll('details').forEach(node=>node.open=false);
  dialog.scrollTop=0;
  // Keep focus within the original tap so mobile browsers can open the keyboard.
  if(voice)voice.setWriting(true,focus);
  else{
    input.closest('[data-voice-editor]').hidden=false;
    if(focus)input.focus();
  }
  clearPreview();
  return true;
}
el('fieldCommand').onclick=()=>openDesk(true);
el('fieldBoardMic').onclick=()=>{
  const state=officialTaskState();
  if(!board.open||dialog.open||busy||!state||state.actor.id!==owner||state.blocked||sessionExpired()||!online())return refresh();
  openDesk(true);
};
dialog.addEventListener('close',()=>{if(!dialog.open){input.value='';clearPreview();}});
input.addEventListener('input',()=>{if(voice?.preservesInput())return;clearPreview();fromLink=false;el('fieldError').textContent='';});
input.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&(e.isComposing||e.keyCode===229||e.repeat||voice?.listening())){
    e.preventDefault();
    if(voice?.listening())voice.reveal();
    else if(e.isComposing)el('fieldError').textContent='입력을 마친 뒤 전송하세요.';
  }
});
el('fieldForm').onsubmit=async e=>{
  e.preventDefault();if(busy||!dialog.open)return;
  if(voice?.listening()){voice.reveal();return;}
  input.blur();
  try{
    if(!online()||sessionExpired())throw Error('연결과 운동 상태를 확인하세요.');
    if(!validDesk(location,checkinId,window.clubCheckin)||openedScope!==window.clubCheckin?.scope)throw Error('게임 또는 권한이 바뀌었습니다. 오늘 게임에서 다시 확인하세요.');
    voice?.checkInput();
    if(!fromLink&&!isSampleMode()&&voice?.route?.())return;
    if(!fromLink&&voice?.offerText())return;
    const rows=arrivalRows();
    let cmd;
    try{cmd=plan(input.value,officialTaskState(),session.players,rows);}
    catch(e){
      if(!voice)throw e;
      let line;
      try{line=voice.translate(input.value);}
      catch(err){
        if(/동명이인|대진의 교체|권한|일시 정지|처리 확인/.test(e.message))throw e;
        if(!fromLink&&voice.ask(input.value)){
          el('fieldError').textContent='';
          return;
        }
        throw err;
      }
      if(line===input.value)throw e;
      cmd=plan(line,officialTaskState(),session.players,rows);
      input.value=line;
    }
    const {kind,actor,ids,key,match}=cmd;
    if(actor!==owner||!officialActor(actor))throw Error('임원 권한이 변경됐습니다.');
    if(kind==='regenerate')return previewRedraw();
    const voiceCorrection=correctionFor(kind);
    rememberDraft();
    let run;
    if(kind==='예약'){
      if(!confirm(cmdNames()+' 파트너 예약을 요청할까요?'))return;
      run=()=>sendOfficialPartnerReservation(actor,...ids,voiceCorrection);
    }else if(kind==='편성'){
      const pool=officialQueueCandidatePool([]);
      if(ids.some(id=>!pool.some(p=>p.id===id)))throw Error('예약 가능한 선수를 확인하세요.');
      run=()=>{openOfficialQueueCompose(actor,ids[0]);if(_officialReplaceCtx?.kind==='compose'&&_officialReplaceCtx.actorId===actor&&_officialReplaceCtx.picked[0]===ids[0]){
        _officialReplaceCtx.picked=ids.slice(0,3);return _officialComposeToggle(ids[3],voiceCorrection);
      }};
    }else if(match){
      if(opening!==lineup())throw Error('대진이 바뀌었습니다. 닫고 새 대진에서 다시 확인하세요.');
      const active=kind==='코트';
      const pool=active?officialActiveReplaceCandidates(match):null;
      const candidates=active?[...pool.waiting,...pool.others]:officialQueueCandidatePool(match.playerIds||[...match.t1Ids,...match.t2Ids]);
      const candidate=candidates.find(p=>p.id===ids[1]);
      if(!candidate||(!active&&match.reservationId))throw Error('교체할 수 없는 조합입니다. 선수 교체 메뉴를 확인하세요.');
      run=()=>active?sendOfficialActiveReplace(actor,match.id,ids[0],candidate,voiceCorrection):sendOfficialQueueReplace(actor,queueIdentity(match),ids[0],candidate,voiceCorrection);
    }else if(kind==='휴식'||kind==='복귀'){
      const target=session.players.find(p=>p.id===ids[0]);
      if(!['wait','playing','rest'].includes(target.status))throw Error('현재 참가 중인 선수의 상태만 변경할 수 있습니다.');
      if(!target.locked&&target.status!=='playing'&&!confirm(cmdNames()+' 님을 '+kind+' 처리할까요?'))return;
      run=()=>sendOfficialPlayerStatus(actor,kind==='휴식'?'rest':'wait',ids[0],voiceCorrection);
    }
    else run=()=>sendOfficialArrival(actor,key,voiceCorrection);
    function cmdNames(){return parse(input.value).names.join(' · ');}
    voice?.forget();showBusy(true);dialog.close();await run();
  }catch(err){if(dialog.open){el('fieldError').textContent=err.message;el('fieldError').scrollIntoView?.({block:'nearest'});}else toast('현황에서 처리 결과를 확인하세요.');}
  finally{if(busy)showBusy(false);}
};
window.fieldDeskConnection=v=>{connected=v;refresh();};
window.fieldDeskRefresh=()=>{refresh();queueMicrotask(offer);};
setInterval(refresh,3000);
})();
