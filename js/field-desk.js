(function(){
'use strict';
// Counted bookings stay local. A one-game paraphrase must never discard a requested count.
function countedPair(text){
  const line=text.normalize('NFC').trim().replace(/[.!。]$/,'').replace(/(?:해 *줘|해 *주세요)$/,'').trim();
  const m=line.match(/^([가-힣A-Za-z0-9]{2,22}) +([가-힣A-Za-z0-9]{2,20}) +(?:(?:같은 *편|고정 *파트너|파트너|고정) +)?(\d+|한|두|세|네) *(?:게임|경기|판|겜) *(?:같은 *편|고정 *파트너|파트너|고정)? *예약$/);
  if(!m)return null;
  const pairGames=({한:1,두:2,세:3,네:4})[m[3]]||Number(m[3]);
  if(![1,2,3].includes(pairGames))throw Error('같은 편 예약은 1~3게임을 선택하세요.');
  return {kind:'예약',names:m.slice(1,3),pairGames};
}
function parse(text){
  const counted=countedPair(text);
  if(counted)return counted;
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
function redrawChoices(next,num=0){
  const choices=[];
  next.forEach((q,i)=>{
    const rank=i+1;
    if(num&&num!==rank)return;
    const id=String(q.queueId||q.id||'');
    if(!id||q.reservationId||q.partnerReservationId||q.manualComposed||q.locked||q.fixed||q.pinned||
      q.restPass||q.profileKeptLineup||q.notifiedAt||q.yieldedAt||q.pendingYield||q.expected)return;
    const ids=[...(q.t1Ids||[]),...(q.t2Ids||[])];
    if(q.t1Ids?.length!==2||q.t2Ids?.length!==2||new Set(ids).size!==4||
       q.playerIds?.length!==4||!ids.every(p=>p&&q.playerIds.includes(p))||
       next.filter(row=>String(row.queueId||row.id||'')===id).length!==1)return;
    choices.push({rank,id,q});
  });
  return choices;
}
function plan(text,state,players,arrivals){
  if(!state||state.blocked)throw Error(state?.blocked||'운영진 권한과 운동 상태를 확인하세요.');
  const cmd=parse(text),{kind,names,num}=cmd;
  if(kind==='regenerate'){
    if(!state.actor.isClubOfficial)throw Error('대기 대진은 정식 클럽 임원만 다시 짤 수 있어요.');
    const choices=redrawChoices(state.next,num);
    if(num>state.next.length)throw Error('현재 대기 순위를 확인하세요.');
    if(!choices.length)throw Error('다시 짤 자동 대진이 없습니다. 예약·고정·보류된 경기는 유지합니다.');
    return {kind,actor:state.actor.id,choices};
  }
  const arrival=['도착','지각 등록','참가 등록'].includes(kind);
  if(new Set(names).size!==names.length)throw Error('서로 다른 선수를 지정하세요.');
  const people=names.map((n,i)=>{
    if(!cmd.pairGames)return one(arrival?arrivals:players,n);
    // Keep the full name first. Strip a particle only when no player has that name.
    let matches=byName(players,n);
    if(!i&&!matches.length){
      const bare=['와','과','이랑','랑','하고'].filter(part=>n.endsWith(part)).map(part=>n.slice(0,-part.length));
      matches=players.filter(p=>bare.some(name=>byName([p],name).length));
    }
    if(matches.length!==1)throw Error(n+' 님의 이름을 명단에서 확인하세요. 동명이인은 대진 예약에서 직접 고르세요.');
    return matches[0];
  });
  if(arrival){
    const same=players.filter(p=>p.name===names[0]),candidate=people[0];
    if(same.length>1||same.length&&(candidate.kind==='roster'||candidate.playerId!=null&&String(candidate.playerId)!==String(same[0].id)))throw Error('동명이인을 확인하세요.');
  }
  const ids=people.map(p=>p.id);
  const args={kind,ids,actor:state.actor.id,key:people[0].candidateKey};
  if(cmd.pairGames){
    if(new Set(ids).size!==2)throw Error('서로 다른 선수 두 명을 지정하세요.');
    args.pairGames=cmd.pairGames;
  }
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
if(typeof module!=='undefined'){module.exports={plan,parse,ready,deskLink,validDesk,scopedArrivals,redrawChoices};return;}
globalThis.officialRedrawChoices=redrawChoices;
const el=id=>document.getElementById(id);
const board=el('fieldBoard'),dialog=el('fieldDialog'),input=el('fieldInput');
const announcer=globalThis.CourtCall?.create(el('fieldCall'),el('fieldStatus'));
async function voiceLines(rows,actorId,scope){
  if(scope!==window.clubCheckin?.scope)throw Error('operator');
  if(!online()||document.hidden||!officialServerReady()||selectedOfficialPlayer()?.id!==actorId)throw Error('operator');
  if(window.clubCheckin)return window.clubCheckin.broadcast({rows},true);
  const send=firebase.functions().httpsCallable('courtVoiceLine',{timeout:105000});
  return (await send({rows,mode:'daily',gameId:checkinId,actorId,grantToken:officialGrantToken})).data;
}
function calls(state,all=false){
  if(!announcer||document.hidden||state.blocked||!online())return [];
  return CourtCall.daily(state,m=>ready(m,officialQueueReadyForHandoff),all);
}
const help=el('dailyInfo')?.querySelector?.('p');
if(help?.prepend)help.prepend('선수 추가 · 강가람 여 30대 B 추가',document.createElement('br'),
  '가람 대진 앞으로 · 다음 경기 불러줘',document.createElement('br'));
let connected=false,owner='',busy=false,lock,opening,openedScope;
const lineup=()=>JSON.stringify([session.event.active,eventNextList()].map(a=>(a||[]).map(m=>[m.id,m.queueId,m.court,m.startedAt,m.t1Ids,m.t2Ids,m.playerIds])));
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
// Keep the board usable for broadcasts outside play. Never turn this state
// into an officer command context, even if the board was open at the last point.
function displayOnly(){
  const ev=session?.event;
  if(!ev||session.capabilities?.officialOpsV1!==true||sessionExpired())return;
  const ended=!!ev.finishMode&&!ev.active?.length&&!ev.next?.length;
  if(!ended&&ev.operationStarted!==false)return;
  const actor=selectedOfficialPlayer();
  if(!actor||!['wait','playing','rest'].includes(actor.status)&&
     !(ev.operationStarted===false&&actor.isClubOfficial&&['invited','planned'].includes(actor.status)))return;
  return {actor,active:[],next:[],blocked:ended?'경기 완료':'운동 준비 중',ended};
}
function audioBoard(state,live){
  const ev=session.event;
  return {...state,operationStarted:!!live,paused:!!ev.paused,completed:ev.completed??0,
    courts:ev.courts,operatingCourtIds:globalThis.officialOperatingCourtIds?.()||ev.operatingCourtIds,drainingCourtIds:ev.drainingCourtIds,finishMode:!!ev.finishMode,
    next:state.next.map(q=>{
      const waiting=!!live&&ready(q,officialQueueReadyForHandoff);
      const target=waiting&&q.cueState==='free'&&Number(q.targetCourt);
      return {...q,ready:waiting,court:target&&!state.active.some(m=>+m.court===target)?target:null};
    })};
}
const mainSync=globalThis.CourtCall?.mainSender?.(()=>{
  if(!session||sessionExpired())return;
  const state=officialTaskState()||displayOnly();
  if(!state)return;
  const sample=isSampleMode(),id=state.actor.id,scope=window.clubCheckin?.scope;
  // A second finish request must not silence the previous court.
  const audio=sendingKey&&!session.event.paused&&state.blocked==='처리 확인 중'?{...state,blocked:''}:state;
  const rows=calls(audio,true),assigned=rows.filter(c=>Number(c.place??c.m.court)>0);
  const projection=audioBoard(audio,!audio.blocked);
  const court=c=>Number(c.place??c.m.court);
  const courts=assigned.filter((c,i)=>assigned.findIndex(x=>court(c)===court(x))===i).sort((a,b)=>court(a)-court(b));
  return {key:JSON.stringify([checkinId,session.createdAt,session.rolloverAt,id,window.clubCheckin?.scope]),
    autoScope:!sample&&session.capabilities?.officialAutoHandoffV1?
      'kmAutoCall:'+JSON.stringify([checkinId,session.createdAt,session.rolloverAt,window.clubCheckin?.gameDate]):'',
    ready:!sample&&online()&&officialServerReady(),sample,ended:state.ended,choice:calls(audio)[0],
    board:projection,opening:globalThis.CourtCall?.dailyOpening?.(projection,assigned),
    local:announcer?.device,courts,lines:rows=>voiceLines(rows,id,scope)};
});
const automatic=announcer?.device?.automatic;
if(automatic)window.fieldHandoff={
  enabled:()=>automatic.enabled(),
  toggle(){
    mainSync?.();
    const on=automatic.switchMode();
    renderEvent();
    toast(on?'경기 종료 후 이 기기에서 다음 조를 호명합니다.':'수동 호명 · 방송에서 코트를 선택하세요.');
  },
  begin(m,id){
    mainSync?.();
    return automatic.begin(m,id);
  }
};
let boardScope,displayedCall;
function refresh(){
  mainSync?.();
  if(!board.open&&!dialog.open)return;
  const live=officialTaskState(),state=live||(board.open&&displayOnly());
  if(!state||state.actor.id!==owner||sessionExpired()||(dialog.open&&openedScope!==window.clubCheckin?.scope)||
     (board.open&&boardScope!==window.clubCheckin?.scope)){
    announcer?.stop();input.value='';board.close();dialog.close();return;
  }
  if(!live&&dialog.open){input.value='';dialog.close();}
  voice?.check();
  if(!board.open)return;
  const blocked=!online()?'연결 끊김 · 마지막 대진':state.blocked;
  el('fieldStatus').textContent=blocked|| (isSampleMode()?'연습 중':'실시간')+' · '+new Date().toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'});
  const choices=calls(state,true);
  const receiverBoard=audioBoard(state,live),actorId=owner,scope=boardScope;
  announcer?.check(choices,{board:receiverBoard,
    broadcast:!isSampleMode()&&officialServerCapable()?{
      key:JSON.stringify([checkinId,session.createdAt,session.rolloverAt,owner,boardScope]),
      local:true,lines:rows=>voiceLines(rows,actorId,scope)
    }:null,
    game:window.clubCheckin?.gameDate||session.gameDate||'',
    ready:online()&&!document.hidden,paused:!!session.event.paused,
    ended:!!state.ended,inPlay:!!live&&!!(state.active.length||state.next.length)});
  const first=globalThis.CourtCall?.dailyOpening?.(receiverBoard,choices)||calls(state)[0];
  displayedCall=first?.phrase;
  announcer?.caption(CourtCall.callScope?.(first).label||'호명');
  el('fieldCall').disabled=!first&&!announcer?.playing();
  el('fieldBoardMic').disabled=busy||!!blocked;
  el('fieldBoardMic').hidden=true;
  const [nowTitle,nextTitle]=board.querySelectorAll('h2');
  if(nowTitle)nowTitle.textContent=live?'지금 경기 중':state.blocked;
  if(nextTitle)nextTitle.hidden=!live;
  el('fieldNext').hidden=!live;
  const line=(label,m)=>{
    const row=document.createElement('div');
    for(const t of [label,m?m.t1.join(' · '):'비어 있음',m?'대':'',m?m.t2.join(' · '):'']){
      const cue=t===label&&m&&choices.find(c=>c.m===m&&(m.court||m.cueState==='free'));
      const span=document.createElement(cue?'button':'span');
      span.textContent=cue?label+' ▶':t;
      if(cue){
        span.className='court-play';span.type='button';
        span.setAttribute('aria-label',label+' 호명');
        span.onclick=()=>speak(cue.phrase);
      }
      row.append(span);
    }
    return row;
  };
  el('fieldNow').replaceChildren(...(live?eventCourtRows(session.event).map(x=>line(x.court+'코트',x.match)):
    [state.ended?'모든 경기가 끝났습니다.':'잠시 후 경기를 시작합니다.']));
  const list=state.next.map((q,i)=>line((q.targetCourt&&q.cueState==='free'?q.targetCourt+'코트 ':(i+1)+'번 ')+(q.restPass?'보류':ready(q,officialQueueReadyForHandoff)?'준비':'대기'),q));
  el('fieldNext').replaceChildren(...(list.length?list:['다음 대진을 기다리고 있습니다.']));
}
function speak(requested,nextOnly=false){
  if(announcer?.playing())return announcer.stop();
  const state=officialTaskState();
  if(!board.open||!state||state.actor.id!==owner||state.blocked||sessionExpired()||!online())return refresh();
  const choices=calls(state,true);
  const opening=!requested&&!nextOnly&&globalThis.CourtCall?.dailyOpening?.(audioBoard(state,true),choices);
  const choice=requested?announcer?.choose(choices,requested):opening||calls(state)[0];
  if(!requested&&!nextOnly&&choice?.phrase!==displayedCall)return refresh();
  if(!choice){el('fieldStatus').textContent='지금 준비 가능한 대진이 없습니다';return;}
  announcer.toggle(choice);
}
async function wake(){
  if(board.open&&!document.hidden&&!lock)try{lock=await navigator.wakeLock.request('screen');lock.addEventListener('release',()=>lock=null);}catch{}
}
function openBoard(){
  const s=officialTaskState()||displayOnly();
  if(!s||sessionExpired())return;
  owner=s.actor.id;boardScope=window.clubCheckin?.scope;board.showModal();refresh();wake();
}
board.onclose=()=>{lock?.release();announcer?.stop();};
window.addEventListener('pagehide',()=>announcer?.stop());
document.addEventListener('visibilitychange',()=>{refresh();wake();});
el('fieldCall').onclick=()=>speak();
const arrivalRows=()=>scopedArrivals(officialArrivalPlayers(),officialPrimaryClub());
const voiceNames=()=>{
  const seen=new Set(session.players.map(p=>String(p.id)));
  return [...session.players,...arrivalRows().filter(c=>!c.playerId||!seen.has(String(c.playerId)))].map(p=>p.name);
};
const reviewButton=el('fieldReview'),preview=el('fieldPlan');
let redraw=null;
function clearPreview(){
  selection=null;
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
    if(!ids.includes(out.id)||ids.includes(incoming.id)||(!active&&(m.reservationId||m.partnerReservationId||m.restPass))||
       officialTaskTargetBusy(m,active?'match':'queue'))return;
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
    // A resolved command goes to the same confirmation as the manual action.
    // Never send its canonical sentence back through the interpreter.
    return submitField(true);
  }
});
// Match the reservation that is on screen, not the first row in the queue.
// A partner request that has already found opponents still belongs to the pair.
function bookings(state){
  const rows=[];
  const pairs=officialPartnerReservations();
  for(const r of pairs){
    if(!r.id||!r.team1.every(Boolean)||new Set(r.team1).size!==2)continue;
    const names=r.team1.map(id=>session.players.find(p=>p.id===id)?.name);
    if(!names.every(Boolean))continue;
    const index=state.next.findIndex(q=>q.reservationId===r.id||q.partnerReservationId===r.id);
    const status=r.pairGames>1?officialPairProgress(r):index>=0?(index+1)+'순위':'상대 대기';
    rows.push({type:'pair',id:r.id,rank:index+1,names,label:names.join(' · ')+' 같은 편 · '+status});
  }
  state.next.forEach((q,i)=>{
    if(q.partnerReservationId||pairs.some(r=>r.id===q.reservationId))return;
    const match=q.reservationId&&session.reservations?.some(r=>r.id===q.reservationId&&r.mode==='match');
    if(!match&&(!q.manualComposed||q.reservationId))return;
    const names=[...(q.t1||[]),...(q.t2||[])];
    if(names.length===4)rows.push({type:'queue',id:queueIdentity(q),rank:i+1,names,label:(i+1)+'순위 · '+teamNames(q)});
  });
  return rows;
}
function actionState(){
  const state=officialTaskState();
  if(!dialog.open||fromLink||!state||state.actor.id!==owner||!officialActor(owner)||
    sessionExpired()||!online()||!validDesk(location,checkinId,window.clubCheckin)||
    openedScope!==window.clubCheckin?.scope||(!isSampleMode()&&!officialServerReady()))
    throw Error('현재 경기와 임원 연결을 확인하세요.');
  if(state.blocked)throw Error(state.blocked);
  if(opening!==lineup())throw Error('대진이 바뀌었습니다. 다시 열고 확인하세요.');
  return state;
}
// A menu name opens the same controls as a tap. A specific command must
// still resolve to a live player, slot and one existing confirmation.
function menuRequest(text){
  if(/[\r\n?？#@]/.test(text))return null;
  const s=text.normalize('NFC').replace(/\s/g,'').replace(/[.!。]$/,'');
  const title=s.replace(/(?:을|를)?(?:좀)?(?:메뉴|화면|창)?(?:을|를)?(?:열어|열기|보여|보기|띄워|해|하기)(?:줘|주세요|줄래|봐)?$/,'');
  const tool=({선수교체:'replace',교체:'replace',대진예약:'reserve',예약:'reserve',파트너예약:'reserve',
    대진순서변경:'order',순서변경:'order',대기순서변경:'order',선수상태:'status',선수상태변경:'status',상태변경:'status',
    대진판:'board',다음호명:'call',다음대진호명:'call',다음경기호명:'call',다음대진불러:'call',선수추가:'add',참가자추가:'add'})[title];
  if(typeof tool==='string')return {tool};
  if(/^(?:다음|다음대진|다음경기|다음게임)(?:을|를)?(?:불러|호명해)(?:줘|주세요)$/.test(s))return {tool:'call'};
  const slot=title.match(/^(?:대기)?([1-9]\d?)(코트|순위|번)(?:대진|경기)?(?:에서|의|에)?(?:선수)?교체$/);
  if(slot)return {tool:'replace',court:slot[2]==='코트'?+slot[1]:0,rank:slot[2]==='코트'?0:+slot[1]};
  return null;
}
function leaveDesk(){
  voice?.forget();
  dialog.close();
  if(board.open)board.close();
}
function openMenu({tool,court,rank}){
  const state=actionState();
  if(state.reasons?.[tool])throw Error(state.reasons[tool]);
  if(tool==='call'&&globalThis.CourtCall?.isIPad?.()===false)throw Error('방송은 아이패드에서만 사용할 수 있어요.');
  if(tool==='board'||tool==='call'){
    dialog.close();
    if(!board.open)openBoard();
    if(tool==='call'&&board.open)speak(null,true);
    return;
  }
  if(tool==='add')return openAddition(state,{});
  let row;
  if(court||rank){
    row=court?state.active.find(m=>Number(m.court)===court):state.next[rank-1];
    if(!row)throw Error('현재 코트와 대기 순위를 확인하세요.');
    if(rank&&(row.reservationId||row.partnerReservationId))throw Error('대기 예약 선수는 예약을 먼저 확인하세요.');
  }
  leaveDesk();
  openOfficialTask(tool);
  if(row){
    const id=court?row.id:queueIdentity(row);
    const target=Array.from(el('officialTaskList').querySelectorAll('button')).find(b=>
      (court?b.dataset.matchId:b.dataset.queueId)===String(id));
    target?.closest('.official-task-group')?.scrollIntoView({block:'center'});
    target?.focus({preventScroll:true});
  }
}
function byName(rows,name){
  return rows.filter(p=>p.name===name||/^[가-힣]{3}$/.test(p.name)&&p.name.slice(1)===name);
}
function queueOrStatus(text){
  if(/[\r\n?？#@]/.test(text))return null;
  const s=text.normalize('NFC').replace(/\s/g,'').replace(/[.!。]$/,'');
  const pair=s.match(/^(?:대기)?([1-9]\d?)(?:번|순위)(?:대진)?(?:을|를|하고|과|와|이랑|랑)?([1-9]\d?)(?:번|순위)(?:(?:으로|로)(?:이동|변경|옮겨|올려|내려)?|(?:대진)?(?:순서|자리)(?:바꿔|변경|교환))(?:해)?(?:줘|주세요)?$/);
  if(pair){
    const from=+pair[1],to=+pair[2];
    if(Math.abs(from-to)!==1||from<to&&s.includes('올려')||from>to&&s.includes('내려'))
      throw Error('한 칸씩 옮길 앞뒤 순위를 확인하세요.');
    return {action:from>to?'up':'down',rank:from};
  }
  const back=s.match(/^([가-힣a-zA-Z0-9]{2,20}?)(?:님|선수)?(?:을|를)?(?:상태를?)?도착전(?:으로)?(?:되돌려|돌려|변경|바꿔|처리)?(?:해)?(?:줘|주세요)?$/);
  const move=s.match(/^(?:대기)?(?:([1-9]\d?)(?:번|순위)|([가-힣a-zA-Z0-9]{2,20}?)(?:님|선수)?(?:이|가|의|네)?(?:있는|들어간)?)(?:대기)?(?:대진|경기|게임|겜|순서|순위)?(?:를|을)?(?:한칸|한단계|좀)?(앞으로|뒤로|위로|아래로|올려|내려|당겨|미뤄|보류|재개|입장)(?:옮겨|보내|이동|당겨|미뤄)?(?:해)?(?:줘|주세요)?$/);
  if(!back&&!move)return null;
  const state=actionState(),name=back?.[1]||move?.[2];
  let rank=Number(move?.[1]);
  if(name){
    const hits=byName(session.players,name);
    if(!hits.length)return null;
    if(hits.length!==1)throw Error('선수의 전체 이름이나 대기 순위를 확인하세요.');
    const p=hits[0];
    if(back)return {action:'status',names:[p.name],state:'unarrive'};
    const matches=state.next.filter(q=>{
      const index=officialTaskLineup(q).indexOf(String(p.id));
      return index>=0&&[...q.t1,...q.t2][index]===p.name;
    });
    if(matches.length!==1)throw Error('해당 선수의 대기 대진이 한 건이 아닙니다. 대기 순위를 지정하세요.');
    rank=state.next.indexOf(matches[0])+1;
  }
  const verb=move[3];
  return {action:/앞|위|올려|당겨/.test(verb)?'up':/뒤|아래|내려|미뤄/.test(verb)?'down':
    verb==='보류'?'hold':verb==='재개'?'resume':'enter',rank};
}
function openAddition(state,spec){
  if(!state.actor.isClubOfficial)throw Error('신규 선수 추가는 클럽 임원만 할 수 있습니다.');
  if(session.event.finishMode)throw Error('마무리 중에는 선수를 추가할 수 없습니다.');
  const id=state.actor.id;
  leaveDesk();
  if(officialOverviewMode!=='add')setOfficialOverviewMode('add');
  const field=k=>el('officialAdd'+k+'_'+id),name=field('Name');
  if(!name)return toast('운영 현황에서 선수 추가를 열어 주세요.');
  if(spec.name||spec.gender||spec.grade||spec.ageGroup||spec.guest){
    name.value=spec.name||'';
    field('Grade').value=spec.grade||'C';
    field('Gender').value=spec.gender==='F'?'여':'남';
    field('Age').value=spec.ageGroup||'40대';
    field('Guest').checked=!!spec.guest;
  }
  name.closest('.official-add-player')?.scrollIntoView({block:'center'});
  (!spec.name?name:!spec.grade?field('Grade'):field('Gender')).focus({preventScroll:true});
}
async function addPlayer(spec){
  const state=actionState(),{name,gender,grade,ageGroup,guest}=spec;
  if(spec.team)throw Error('자유운동에서는 청팀·홍팀을 지정할 수 없습니다.');
  if(session.event.finishMode)throw Error('마무리 중에는 선수를 추가할 수 없습니다.');
  const options=arrivalRows(),present=session.players;
  const existing=byName(present,name),arrivals=guest?[]:byName(options,name);
  if(existing.length>1||arrivals.length>1||arrivals.length&&existing.length&&
    (arrivals[0].playerId!==existing[0].id||arrivals[0].kind==='roster'))
    throw Error('동명이인이 있습니다. 전체 이름을 쓰거나 선수 추가에서 명부를 확인하세요.');
  if(existing.length&&!arrivals.length)throw Error(existing[0].name+' 님은 이미 참가 명단에 있습니다. 선수 상태를 확인하세요.');
  if(arrivals.length){
    const c=arrivals[0],p=existing[0]||c;
    if(gender&&p.gender&&gender!==({남:'M',여:'F'}[p.gender]||p.gender)||grade&&p.grade&&grade!==p.grade||
      ageGroup&&p.ageGroup&&ageGroup!==p.ageGroup)
      throw Error('명부 정보와 다릅니다. 동명이인인지 확인하거나 이름만 입력해 명부 기준으로 추가하세요.');
    if(!c.candidateKey||officialArrivalPlayers().filter(x=>x.candidateKey===c.candidateKey).length!==1)
      throw Error('명부의 동일 선수를 다시 확인하세요.');
    voice?.forget();dialog.close();showBusy(true);
    try{await sendOfficialArrival(owner,c.candidateKey);}
    finally{showBusy(false);}
    return;
  }
  if(!guest&&byName(officialArrivalPlayers(),name).length)
    throw Error('다른 클럽 명부의 이름입니다. 방문 선수라면 게스트로 추가하세요.');
  if(spec.incomplete||!name||!gender||!grade)return openAddition(state,spec);
  if(!Object.hasOwn(OFFICIAL_GRADE_LEVEL,grade)||!['M','F'].includes(gender))
    throw Error('선수의 급수와 성별을 확인하세요.');
  const revision=session.serverRevision,entered=input.value,room=session;
  function verify(){
    const {actor}=actionState();
    if(!actor.isClubOfficial)throw Error('신규 선수 추가는 클럽 임원만 할 수 있습니다.');
    if(document.hidden||input.value!==entered||revision!==session.serverRevision||session.event.finishMode||
       byName(session.players,name).length||!guest&&byName(officialArrivalPlayers(),name).length||
       officialRequests.some(r=>r.type==='official-player-create'&&r.name===name&&
         (officialRequestPending(r)||r.serverAppliedAt&&r.serverRevision>session.serverRevision)))
      throw Error('이미 등록했거나 명단이 바뀌었습니다. 현재 명단을 확인하세요.');
    return actor;
  }
  verify();
  const info=[gender==='F'?'여':'남',ageGroup||'연령 미입력 · 기본 40대',grade==='E'?'초심':grade+'조'].join(' · ');
  if(!confirm(name+' 님을 오늘 '+(guest?'게스트':'선수')+'로 추가할까요?\n'+info+'\n대기 명단에 들어가며 진행 중인 경기는 유지됩니다.'))return;
  const actor=verify();
  const now=Date.now(),operationId=createOfficialOperationId('player-create');
  const profile={name,gender,grade,ageGroup:ageGroup||'40대',isGuest:!!guest,
    level:Math.max(1,OFFICIAL_GRADE_LEVEL[grade]-(gender==='F'?1:0))};
  const playerId='dpv2_'+operationId;
  showBusy(true);
  try{
    const ok=await pushOfficialRequest({type:'official-player-create',operationId,actorPlayerId:actor.id,actorPlayerName:actor.name,
      playerId,...profile,createdAt:now,expiresAt:now+OFFICIAL_OPERATION_TTL_MS,observedUpdatedAt:session.updatedAt||0,
      source:'club-official-player-create'},name+' 선수 추가');
    if(ok&&session===room&&isSampleMode()){
      session.players.push({...profile,id:playerId,status:'wait',statusLabel:compactLabel('wait'),games:0,joinedAt:now,lastStatusAt:now});
      render();
    }
    if(ok){voice?.forget();dialog.close();}
  }finally{showBusy(false);}
}
function queueExchanges(request,state){
  const people=request.names.map(n=>one(session.players,n));
  const rows=[];
  let reason='';
  state.next.forEach((q,i)=>{
    const rank=i+1;
    if(request.rank&&request.rank!==rank)return;
    const id=queueIdentity(q),ids=officialTaskLineup(q);
    const names=[...(q.t1||[]),...(q.t2||[])];
    let [out,incoming]=people;
    if(request.mutual&&!ids.includes(out.id)&&ids.includes(incoming.id))[out,incoming]=[incoming,out];
    if(!ids.includes(out.id))return;
    if(ids.includes(incoming.id)){reason=rank+'순위에 두 선수가 이미 함께 있습니다. 대진은 그대로입니다.';return;}
    if(!id||state.next.filter(r=>queueIdentity(r)===id).length!==1||new Set(ids).size!==4||
       names[ids.indexOf(out.id)]!==out.name||officialTaskTargetBusy(q,'queue')||
       people.some(p=>!p.id||p.registrationCancelled||officialStatusBusy(p))){
      reason=rank+'순위 또는 선수 상태가 바뀌었습니다. 대진을 확인하세요.';return;
    }
    if(q.reservationId||q.partnerReservationId){
      reason=rank+'순위는 예약 경기입니다. 예약을 유지한 채 선수를 교체할 수 없습니다.';return;
    }
    const candidate=officialQueueCandidatePool(ids).find(p=>p.id===incoming.id&&p.name===incoming.name);
    if(!candidate){reason=incoming.name+' 님은 '+compactLabel(incoming.status)+' 상태라 교체할 수 없습니다.';return;}
    rows.push({type:'queueSwap',id,rank,out:out.name,outPlayerId:out.id,incoming:incoming.name,
      candidate,revision:people.map(p=>officialStatusRevision(p)),
      label:rank+'순위 · '+out.name+' → '+incoming.name});
  });
  if(!rows.length)throw Error(reason||(request.rank?request.rank+'순위에서 교체할 자리를 찾지 못했습니다.':
    people.map(p=>p.name+'('+compactLabel(p.status)+')').join(' · ')+' — 교체할 대진이 없습니다. 같은 편으로 뛰려면 두 이름 뒤에 ‘예약’을 입력하세요.'));
  return rows;
}
function partnerCheck(ids){
  const people=ids.map(id=>session.players.find(p=>p.id===id));
  if(!session.capabilities?.officialPartnerOpsV1)throw Error('이 운동에서는 4명을 골라 대진을 편성하세요.');
  if(session.event.finishMode)throw Error('마무리 중에는 새 예약을 받지 않습니다.');
  if(officialRequests.some(r=>r.type==='official-partner-reservation'&&officialRequestPending(r)))throw Error('앞선 예약을 확인 중입니다.');
  for(const p of people){
    if(!p||!p.id||p.registrationCancelled)throw Error('오늘 참가 명단을 확인하세요.');
    if(!['playing','wait','rest'].includes(p.status))throw Error(p.name+' 님은 '+compactLabel(p.status)+' 상태라 예약할 수 없습니다.');
    if(officialStatusBusy(p))throw Error(p.name+' 님의 상태 변경을 확인 중입니다.');
    if((session.reservations||[]).some(r=>[...(r.team1||[]),...(r.team2||[])].includes(p.id)))
      throw Error(p.name+' 님은 이미 예약이 있습니다.');
  }
  if(officialPartnerGap(people)>=3)throw Error('두 선수의 실력 차가 커 같은 편 자동 예약이 어렵습니다. 상대까지 4명을 지정하세요.');
  return people;
}
function choicesFor(request,state){
  const {action,court,names,rank,handoff}=request;
  if(action==='swap'||action==='status'){
    const players=session.players;
    const active=state.active.filter(m=>!m.completedAt&&!m.cancelledAt);
    if(action==='swap'&&names.length===2){
      const onCourt=n=>active.some(m=>[...m.t1,...m.t2].includes(n));
      if(request.queueOnly||!request.explicit&&!names.some(onCourt))return queueExchanges(request,state);
      if(active.some(m=>names.every(n=>[...m.t1,...m.t2].includes(n))))
        throw Error('두 선수는 이미 같은 코트에서 경기 중입니다. 다른 교체 선수를 지정하세요.');
    }
    const {out,incoming,match}=window.VoiceIntents.playerTarget(active,request,players);
    const p=one(players,out),id=p.id;
    if(!id||p.registrationCancelled||officialStatusBusy(p)||match&&officialTaskTargetBusy(match,'match'))
      throw Error('선수 또는 경기 변경을 확인 중입니다. 현황을 확인하세요.');
    const playing=p.locked||p.status==='playing';
    if(!!match!==!!playing||p.currentMatchId&&!match)throw Error('선수 상태와 진행 경기가 다릅니다. 대진을 다시 확인하세요.');
    const revision=officialStatusRevision(p),status=p.status;
    if(action==='status'){
      if(officialStatusSendingId)throw Error('다른 선수의 상태를 처리 중입니다.');
      if(request.state==='wait'&&playing)throw Error(p.afterMatchStatus?'경기 후 상태가 이미 지정됐습니다. 경기 종료 후 대기로 변경하세요.':'경기 중입니다. 경기가 끝나면 대기로 돌아갑니다.');
      if(playing&&request.state&&p.afterMatchStatus===request.state)throw Error('이미 경기 후 같은 상태로 예약되어 있습니다.');
      const labels={rest:'휴식',wait:'대기 복귀',done:'운동 종료',arrive:'참가 등록',unarrive:'도착 전'};
      const choices=officialPlayerStatusChoices(p,state.actor).filter(k=>labels[k]&&(!request.state||k===request.state)&&
        (!playing||k!==p.afterMatchStatus)&&(k!=='arrive'||arrivalRows().some(r=>r.playerId===id)));
      if(!choices.length)throw Error(out+' 님은 이미 해당 상태이거나 지금 변경할 수 없습니다.');
      return choices.map(k=>({id,type:action,out,state:k,playing:!!playing,status,revision,
        label:out+' · '+(playing?match.court+'코트 경기 후 ':'')+labels[k]}));
    }
    if(!match)throw Error(out+' 님은 진행 중인 경기에 없습니다. 대기 대진은 순위를 지정하세요.');
    const pool=officialActiveReplaceCandidates(match);
    const list=[...pool.waiting,...pool.others].filter(c=>(!incoming||c.name===incoming)&&
      players.filter(r=>r.name===c.name).length===1&&players.some(r=>String(r.id)===String(c.id)&&r.name===c.name&&!r.registrationCancelled&&!officialStatusBusy(r)));
    if(!list.length){
      const who=incoming&&one(players,incoming);
      throw Error(who?incoming+' 님은 '+compactLabel(who.status)+' 상태입니다. 교체 가능 여부를 확인하세요.':'교체할 수 있는 선수가 없습니다. 출전·휴식 상태를 확인하세요.');
    }
    return list.map(c=>({id,type:action,out,incoming:c.name,matchId:match.id,status,revision,candidate:c,
      label:c.name+' · '+c.meta}));
  }
  if(action==='finish'){
    if(handoff&&(!session.capabilities.officialAutoHandoffV1||session.event.finishMode||
      !state.next.some(q=>!q.restPass&&officialQueueReadyForHandoff(q))))
      throw Error('바로 입장할 다음 대진을 확인할 수 없어 경기를 종료하지 않았습니다.');
    const active=state.active.filter(m=>!m.completedAt&&!m.cancelledAt);
    const matches=names?.length
      ?[window.VoiceIntents.finishMatch(active,names,court,session.players)]
      :active.filter(m=>!court||Number(m.court)===court);
    if(!matches.length)throw Error((court?court+'코트에서 ':'')+'진행 중인 경기가 없습니다.');
    if(new Set(matches.map(m=>Number(m.court))).size!==matches.length)throw Error('코트 배정이 겹칩니다. 현재 대진을 확인하세요.');
    return matches.map(m=>({type:'finish',id:m.id,label:activeMatchLabel(m)}));
  }
  if(action==='unbook'){
    if(openBookings!==bookingStamp())throw Error('예약이 바뀌었습니다. 다시 열고 확인하세요.');
    const rows=bookings(state).filter(r=>(!rank||rank===r.rank)&&names.every(n=>r.names.includes(n)));
    if(!rows.length)throw Error(rank||names.length?'조건에 맞는 예약이 없습니다. 진행 경기와 자동 대진은 유지합니다.':'취소할 예약이 없습니다. 진행 경기와 자동 대진은 유지합니다.');
    return rows;
  }
  const q=state.next[rank-1];
  if(!q)throw Error('현재 대기 순위를 확인하세요.');
  return [{type:action,id:queueIdentity(q),rank,held:!!q.restPass,target:q.targetCourt,label:rank+'순위 · '+teamNames(q)}];
}
let selection=null,pendingChoices=null,openBookings='';
function bookingStamp(){
  return JSON.stringify([(session.reservations||[]).map(r=>[r.id,r.team1,r.team2,r.mode,r.pairGames,r.remainingGames]),
    eventNextList().map(q=>[q.reservationId,q.partnerReservationId,!!q.manualComposed])]);
}
async function runChoice(ticket,choice){
  if(busy||selection!==ticket)return;
  const {type,id,rank,label}=choice;
  const check=()=>{
    const state=actionState();
    if(selection!==ticket||input.value!==ticket.text||!id||
       JSON.stringify(choicesFor(ticket.request,state))!==ticket.signature)
      throw Error('선택한 경기 또는 예약이 바뀌었습니다. 다시 확인하세요.');
    if(type==='status'||type==='swap'||type==='queueSwap'){
      if(type==='swap'&&choice.candidate.swap){
        const other=window.VoiceIntents.finishMatch(state.active,[choice.incoming],Number(choice.candidate.court),session.players);
        if(other.id!==choice.candidate.matchId||officialTaskTargetBusy(other,'match'))throw Error('맞교환할 경기를 다시 확인하세요.');
      }
      return;
    }
    const pending=officialRequests.some(r=>officialRequestPending(r)&&
      (type==='finish'?r.matchId===id:type==='pair'?r.reservationId===id:r.queueId===id));
    if(pending)throw Error('이미 처리 중입니다. 대진판을 확인하세요.');
    if(type==='finish'){
      const hits=state.active.filter(m=>m.id===id);
      if(hits.length!==1||!officialFinishGuard)throw Error('진행 경기를 다시 확인하세요.');
      officialFinishGuard.observe(checkinId,state.active);
      const reason=officialFinishGuard.label(hits[0]);
      if(reason)throw Error(reason+' · 현재 경기를 다시 확인하세요.');
    }else if(type==='pair'){
      if(session.capabilities.officialPartnerOpsV1!==true||officialPartnerReservations().filter(r=>r.id===id).length!==1)
        throw Error('파트너 예약을 다시 확인하세요.');
    }else{
      const q=state.next[rank-1];
      if(session.capabilities.officialQueueCardOpsV1!==true||!q||q.pendingYield||
         state.next.filter(x=>queueIdentity(x)===id).length!==1||queueIdentity(q)!==id)
        throw Error('현재 대기 대진을 확인하세요.');
      if(type==='queue'&&!state.actor.isClubOfficial)throw Error('4인 예약 취소는 정식 클럽 임원만 할 수 있습니다.');
      if((type==='hold'||type==='resume')&&(session.capabilities.officialQueueHoldV1!==true||!!q.restPass!==(type==='resume')))
        throw Error('해당 순위의 보류 상태를 확인하세요.');
      if(type==='enter'&&(q.restPass||q.cueState!=='free'||!q.targetCourt||!officialQueueReadyForHandoff(q)))
        throw Error('지금 바로 입장할 수 있는 대진이 아닙니다.');
      if(type==='up'&&rank===1||type==='down'&&rank===state.next.length)throw Error('더 이동할 수 없습니다.');
      if(type==='up'||type==='down'){
        const neighbor=state.next[type==='up'?rank-2:rank];
        if(!queueIdentity(neighbor)||officialTaskTargetBusy(neighbor,'queue'))
          throw Error('이동할 옆 순위의 처리가 끝난 뒤 다시 확인하세요.');
      }
    }
  };
  let sending=false;
  try{
    check();
    const start=()=>{
      check();
      sending=true;showBusy(true);voice?.forget();dialog.close();
    };
    if(type==='queueSwap'){
      const correction=correctionFor('순위');
      start();
      await sendOfficialQueueReplace(owner,id,choice.outPlayerId,choice.candidate,correction);
    }else if(type==='swap'||type==='status'){
      if(type==='status'&&!choice.playing&&['wait','rest'].includes(choice.state)&&!confirm(label+' 처리할까요?'))return;
      const correction=correctionFor(type==='swap'?'코트':choice.state==='rest'?'휴식':choice.state==='wait'?'복귀':'');
      start();
      if(type==='swap')await sendOfficialActiveReplace(owner,choice.matchId,id,choice.candidate,correction);
      else{
        officialStatusSendingId=String(id);
        try{
          if(choice.state==='arrive')await sendOfficialArrival(owner,arrivalRows().find(r=>r.playerId===id).candidateKey);
          else if(choice.state==='unarrive')await sendOfficialUnarrive(owner,id);
          else await sendOfficialPlayerStatus(owner,choice.state,id,correction);
        }
        finally{officialStatusSendingId='';}
      }
    }else if(type==='finish')await sendOfficialCourtComplete(owner,id,undefined,start);
    else if(type==='pair')await sendOfficialPartnerCancel(owner,id,start);
    else if(type==='queue')await sendOfficialQueueDelete(owner,id,start);
    else if(type==='hold')await sendOfficialQueueHold(owner,id,start);
    else if(type==='enter')await sendOfficialQueueEnter(owner,id,start);
    else{
      const verb=type==='resume'?'다시 시작':type==='up'?'한 칸 앞으로 이동':'한 칸 뒤로 이동';
      if(!confirm(label+'\n\n'+verb+'할까요?'))return;
      start();
      if(type==='resume')await sendOfficialQueueResume(owner,id);
      else await sendOfficialQueueMove(owner,id,type==='up'?-1:1);
    }
  }catch(e){
    if(dialog.open){clearPreview();el('fieldError').textContent=e.message;}
    else toast('현황에서 처리 결과를 확인하세요.');
  }finally{if(sending)showBusy(false);}
}
async function reviewAction(request){
  clearPreview();
  el('fieldError').textContent='';
  const choices=choicesFor(request,actionState());
  const ticket=selection={request,text:input.value,signature:JSON.stringify(choices)};
  const player=request.action==='swap'||request.action==='status';
  if(choices.length===1&&(!player||request.state||request.names.length===2))return runChoice(ticket,choices[0]);
  if(request.action==='unbook'||player){
    pendingChoices={ticket,choices,at:Date.now()};
    input.value=ticket.text='';
  }
  preview.textContent=choices[0].type==='queueSwap'?'어느 대진에서 교체할까요? 다른 순위의 빈자리는 자동으로 보충됩니다.':
    request.action==='swap'?request.names[0]+' 님 대신 들어갈 선수를 입력하거나 선택하세요.':
    request.action==='status'?'변경할 상태를 입력하거나 선택하세요.':request.action==='finish'?'종료할 코트를 선택하세요.':'취소할 예약 한 건을 선택하세요.';
  for(const [index,choice] of choices.entries()){
    const button=document.createElement('button');
    button.type='button';button.textContent=(request.action==='unbook'||player?(index+1)+'. ':'')+choice.label;
    button.onclick=()=>runChoice(ticket,choice);
    preview.append(button);
  }
  preview.hidden=false;
  preview.scrollIntoView?.({block:'nearest'});
}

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
  pendingChoices=null;fromLink=linkedDesk=false;owner=state.actor.id;opening=lineup();openBookings=bookingStamp();openedScope=window.clubCheckin?.scope;input.value='';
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
  announcer?.stop();openDesk(true);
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
el('fieldForm').onsubmit=e=>{e.preventDefault();return submitField();};
async function submitField(resolved=false){
  let sending=false;
  if(busy||!dialog.open)return;
  if(voice?.listening()){voice.reveal();return;}
  input.blur();
  try{
    if(!online()||sessionExpired())throw Error('연결과 운동 상태를 확인하세요.');
    if(!validDesk(location,checkinId,window.clubCheckin)||openedScope!==window.clubCheckin?.scope)throw Error('게임 또는 권한이 바뀌었습니다. 오늘 게임에서 다시 확인하세요.');
    voice?.checkInput();
    if(!resolved&&!fromLink&&countedPair(input.value))resolved=true;
    if(!resolved&&!fromLink&&!voice?.draft?.()){
      const prior=pendingChoices;
      pendingChoices=null;
      if(prior&&Date.now()-prior.at<60000){
        const action=prior.ticket.request.action;
        const reply=action==='status'&&input.value.trim().replace(/\s/g,'').match(/^(도착전|도착|참가등록)(?:으로|로)?(?:해줘|해주세요)?$/);
        const i=reply?prior.choices.findIndex(c=>c.state===(reply[1]==='도착전'?'unarrive':'arrive')):
          action==='unbook'?window.VoiceIntents.choiceIndex(input.value,prior.choices):
            window.VoiceIntents.playerReply(input.value,prior.ticket.request,prior.choices,session.players.map(p=>p.name));
        if(reply&&i<0)throw Error('현재 선택할 수 없는 상태입니다. 선수 상태를 확인하세요.');
        if(i>=0){
          selection=prior.ticket;selection.text=input.value;
          return await runChoice(selection,prior.choices[i]);
        }
      }
      const roster=session.players.map(p=>p.name);
      const menu=menuRequest(input.value);
      if(menu)return openMenu(menu);
      const addName=input.value.trim().match(/^([가-힣A-Za-z0-9]{2,20})\s+(?:선수\s*)?추가(?:해줘|해주세요)?[.!]?$/)?.[1];
      const join=window.VoiceIntents?.joinRequest?.(input.value,voiceNames())||
        (addName&&byName([...session.players,...arrivalRows()],addName).length?{name:addName,incomplete:true}:null);
      if(join)return await addPlayer(join);
      const local=queueOrStatus(input.value);
      if(local)return await reviewAction(local);
      const request=voice?.operation?voice.operation(roster,submitField):
        window.VoiceIntents?.operation?.(input.value,'daily',roster);
      if(request?.action==='clarify')return;
      if(request?.action==='partner'){
        input.value=request.names.join(' ')+' 예약';
        resolved=true;
      }else if(request)return await reviewAction(request);
    }
    if(!resolved&&!fromLink&&!isSampleMode()&&voice?.route?.())return;
    if(!resolved&&!fromLink&&voice?.offerText())return;
    if(resolved){actionState();el('fieldError').textContent='';}
    const rows=arrivalRows();
    let cmd;
    try{cmd=plan(input.value,officialTaskState(),session.players,rows);}
    catch(e){
      if(!voice||resolved)throw e;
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
      if(!fromLink)actionState();
      const people=partnerCheck(ids);
      const stamp=()=>JSON.stringify([bookingStamp(),session.serverRevision,input.value,
        ids.map(id=>session.players.find(p=>p.id===id)).map(p=>[p?.id,p?.name,p?.status])]);
      const before=stamp();
      const note=people.some(p=>p.status==='rest')?'휴식 선수가 복귀한 뒤':people.some(p=>p.status==='playing')?'현재 경기가 끝난 뒤':'상대가 정해지면';
      const count=cmd.pairGames||1;
      const detail=count>1?'\n상대 자동 매칭 · 경기 완료 시 1회씩 차감합니다. 연속 출전은 보장되지 않습니다.':'';
      if(!confirm(people.map(p=>p.name).join(' · ')+' 같은 편으로 '+(count>1?count+'게임 ':'')+'예약할까요?\n'+note+' 대진에 반영됩니다.'+detail))return;
      if(!fromLink)actionState();
      if(before!==stamp())throw Error('선수 또는 예약이 바뀌었습니다. 다시 확인하세요.');
      partnerCheck(ids);
      run=()=>sendOfficialPartnerReservation(actor,...ids,voiceCorrection,count);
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
    sending=true;voice?.forget();showBusy(true);dialog.close();await run();
  }catch(err){if(dialog.open){el('fieldError').textContent=err.message;el('fieldError').scrollIntoView?.({block:'nearest'});}else toast('현황에서 처리 결과를 확인하세요.');}
  finally{if(sending)showBusy(false);}
}
window.fieldDeskConnection=v=>{connected=v;refresh();};
window.fieldDeskRefresh=()=>{refresh();queueMicrotask(offer);};
setInterval(refresh,3000);
})();
