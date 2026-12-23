// Public club display. Only uses the same court and queue data shown on the member page.
(function(){
  'use strict';
  if(globalThis.clubBoardView)return;
  function make(parent,tag,text,cls){
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    if(cls)node.className=cls;
    if(tag==='button')node.type='button';
    parent?.append(node);
    return node;
  }
  const open=make(null,'button','대진판','cb-open');
  const dialog=make(document.body,'dialog');
  dialog.id='clubPublicBoard';
  dialog.setAttribute('aria-label','회원 대진판');
  open.setAttribute('aria-haspopup','dialog');
  open.setAttribute('aria-controls',dialog.id);
  const head=make(dialog,'header');
  const title=make(head,'strong');
  const status=make(head,'span');
  const call=make(head,'button','호명 대기');
  const close=make(head,'button','닫기');
  const action=make(null,'button');
  const sub=make(dialog,'p',null,'cb-details');
  const nowHeading=make(dialog,'h2','지금 경기 중');
  const now=make(dialog,'div');
  const nextHeading=make(dialog,'h2','다음 대진');
  const next=make(dialog,'div',null,'cb-next');
  make(document.head,'style',`
    .club-board button.cb-open{width:100%;min-height:52px;border:0;border-radius:10px;background:#195b49;color:#fff;
      cursor:pointer;font:700 clamp(18px,2vw,26px)/1.3 system-ui;margin:0 0 10px}
    #clubPublicBoard{margin:0;border:0;max-width:none;max-height:none;width:100%;height:100vh;height:100dvh;
      overflow:auto;overscroll-behavior:contain;background:#092622;color:#fff;box-sizing:border-box;
      --pad:clamp(10px,2vw,30px);padding:0 var(--pad) max(var(--pad),env(safe-area-inset-bottom));
      font:600 clamp(16px,min(2.6vw,3.2vh),44px)/1.25 system-ui;word-break:keep-all;overflow-wrap:anywhere}
    #clubPublicBoard::backdrop{background:#092622}
    #clubPublicBoard header{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;position:sticky;
      background:#092622;top:0;padding:max(10px,env(safe-area-inset-top)) 0 10px;border-bottom:1px solid #34615a}
    #clubPublicBoard header span{font-size:clamp(14px,1.5vw,21px);font-weight:500;margin-right:auto}
    #clubPublicBoard button{min-height:46px;border:0;border-radius:10px;cursor:pointer;padding:11px 15px;
      font:700 clamp(16px,1.65vw,28px)/1.25 system-ui;background:#aff5c9;color:#07271c}
    #clubPublicBoard button:last-child{color:#fff;background:#205046}
    #clubPublicBoard header button.calling{background:#ff913d;color:#181819}
    #clubPublicBoard button.court-play{background:transparent;color:#ffad68;border:1px solid #ff934780;
      font-size:max(13px,.74em);padding:5px;margin-right:5px}
    #clubPublicBoard [hidden]{display:none}
    #clubPublicBoard button:disabled{opacity:.55;cursor:default}
    #clubPublicBoard .cb-details{color:#c6e3d9;margin:.55em 0 0;font-size:max(15px,.68em)}
    #clubPublicBoard .cb-details:empty{display:none}
    #clubPublicBoard .cb-mine{outline:2px solid #ff994f;outline-offset:-2px;border-radius:10px}
    #clubPublicBoard .cb-finished{color:#c1d6cf}
    #clubPublicBoard h2{font-size:.85em;color:#a6f2c6;margin:.7em 0 .35em}
    #clubPublicBoard>div>div{display:grid;grid-template-columns:20% minmax(0,1fr) 6% minmax(0,1fr);align-items:center;text-align:center;
      border-bottom:1px solid #34615a;padding:.33em .2em}
    #clubPublicBoard b{text-align:left;color:#94eeca;font-size:.85em}
    #clubPublicBoard small{font-size:max(12px,.65em);color:#b7d4cd}
    @media(min-width:1000px){
      #clubPublicBoard>div>div{padding-block:.23em}
    }
    #clubPublicBoard .cb-next{background:#123e36}
    #clubPublicBoard .cb-hold b{color:#f5ce8a}
    #clubPublicBoard .cb-ready{background:#175647}
    body #clubPublicBoard.cb-audience header button{
      flex:0 0 auto;min-height:44px;padding:8px 12px;font-size:15px;background:#343439;color:white}
    body #clubPublicBoard.cb-audience>div>div span{word-break:keep-all;overflow-wrap:anywhere}
    @media(max-width:599px){
      body #clubPublicBoard.cb-audience header{display:grid;grid-template-columns:1fr auto auto}
      body #clubPublicBoard.cb-audience header strong{grid-column:1;min-width:0;overflow-wrap:anywhere}
      body #clubPublicBoard.cb-audience header span{grid-column:1;grid-row:2}
      body #clubPublicBoard.cb-audience header button{grid-row:1/3}
      body #clubPublicBoard.cb-audience>div>div{font-size:clamp(16px,4.3vw,20px);padding-block:.55em}
      #clubPublicBoard header{gap:7px}
      #clubPublicBoard header span{flex:1 1 50%}
      #clubPublicBoard button{flex:1 1 auto;padding:10px 9px}
      #clubPublicBoard b{font-size:13px}
    }
  `);
  let latest,updated=0,watch,lock,requesting=false,standalone,failure='';
  // A member following a BAND post only needs the public fixture.
  const audience=globalThis.location?.pathname?.endsWith('/vault-board.html')&&
    new URLSearchParams(location.search).get('band')==='1';
  if(audience){call.hidden=true;dialog.classList.add('cb-audience');}
  const announcer=audience?null:globalThis.CourtCall?.create(call,status);
  function choices(includeCurrent=false){
    if(!announcer)return [];
    const b=latest.board;
    // Daily courts are replay targets only, even when the queue is empty.
    const queue=b.round||b.active?.some(m=>m.round)?b:{...b,active:[]};
    const rows=globalThis.CourtCall?.team(queue,ready,!!standalone?.onStep)||[];
    if(!includeCurrent||!globalThis.CourtCall)return rows;
    const current=(b.active||[]).filter(m=>m.callReady&&!finished(m)&&!rows.some(c=>c.m===m));
    if(!current.length)return rows;
    return rows.concat(CourtCall.team({...b,active:current,next:[]},ready,false));
  }
  function defaultCall(rows){
    const b=latest.board;
    const route=standalone?.broadcast||latest.memberAudio;
    if(!b.round&&!route?.send){
      const first=CourtCall.dailyOpening?.(b,choices(true));
      if(first)return first;
    }
    return CourtCall.batch(rows);
  }
  function row(parent,label,m,cls){
    const item=make(parent,'div',null,cls);
    const me=standalone?.viewerName;
    if(me&&m&&(m.t1.includes(me)||m.t2.includes(me)))item.classList.add('cb-mine');
    const cue=m&&choices(true).find(c=>c.m===m&&m.court);
    if(cue){
      const b=make(item,'button',label+' ▶','court-play');
      b.setAttribute('aria-label',label+' 호명');
      b.disabled=!!latest.board.paused||!!latest.board.ended||!latest.board.operationStarted;
      b.onclick=()=>play(cue.phrase);
    }else make(item,'b',label);
    make(item,'span',m?m.t1.join(' · '):'비어 있음');
    make(item,'small',m?'대':'');
    make(item,'span',m?m.t2.join(' · '):'');
  }
  const finished=m=>m?.done===true||m?.completed===true;
  const ready=m=>!finished(m)&&m.ready===true&&!m.restPass&&m.t1.length===2&&m.t2.length===2;
  function stopVoice(){
    announcer?.stop();
  }
  function updateStatus(){
    const b=latest?.board;
    if(!dialog.open||!b)return;
    const practice=!!standalone?.onStep||!!standalone?.soundCheck;
    const stale=document.hidden||!!failure||standalone?.connected===false||(!practice&&(navigator.onLine===false||Date.now()-updated>30000));
    const label=stale?'연결 확인 중':b.ended?'경기 완료':b.paused?'일시 정지':!b.operationStarted?'운동 준비 중':b.finishMode?'운동 마무리':'진행 중';
    status.textContent=failure||label+(practice?' · 가상 대진':' · '+new Date(updated).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'})+' 확인');
    const blocked=stale||b.ended||b.paused||!b.operationStarted;
    const available=blocked?[]:choices();
    announcer?.check(blocked?[]:choices(true),{
      game:latest.gameDate||'',ready:!stale,paused:!!b.paused,
      broadcast:standalone?.broadcast||latest.memberAudio,board:b,
      inPlay:!!b.operationStarted&&!!(b.active?.length||b.next?.length),
      ended:!!b.ended&&!b.active?.some(m=>!finished(m))&&!b.next?.some(m=>!finished(m))
    });
    const target=!blocked&&announcer?defaultCall(available):undefined;
    announcer?.caption(CourtCall.callScope?.(target,b).label||'호명');
    call.disabled=(!target||!!announcer?.receiving())&&!announcer?.playing();
    if(!failure&&standalone?.onVoice)action.disabled=stale||!!b.ended;
    return blocked?null:available;
  }
  function paint(){
    if(!dialog.open||!latest)return;
    const b=latest.board,active=b.active||[],queue=b.next||[];
    const courts=new Set(b.operatingCourtIds?.length?b.operatingCourtIds.map(Number):
      Array.from({length:Math.min(12,b.courts)},(_,i)=>i+1));
    active.forEach(m=>courts.add(Number(m.court)));
    title.textContent=latest.clubName||'민턴 LIVE';
    sub.textContent=[latest.gameDate,b.pointSystem&&b.pointSystem+'점',b.gamesPerPlayer&&'인당 '+b.gamesPerPlayer+'게임',
      b.completed>0&&b.completed+'경기 완료'].filter(Boolean).join(' · ');
    const up=queue[0]?.round;
    const commonRound=up&&queue.every(m=>m.round===up);
    nowHeading.textContent=b.round?b.round+'라운드':b.ended?'경기 완료':'지금 경기 중';
    nextHeading.textContent=commonRound?'다음 대진 · '+up+'라운드':'다음 대진';
    now.replaceChildren();
    if(b.ended&&!active.length)now.textContent='모든 경기가 끝났습니다.';
    else for(const id of [...courts].sort((a,b)=>a-b)){
      const m=active.find(m=>Number(m.court)===id);
      const label=(m?.round&&m.round!==b.round?m.round+'R ':'')+id+'코트'+(finished(m)?' 완료':'');
      row(now,label+(m?.num?' · '+m.num+'번':''),m,finished(m)?'cb-finished':'');
    }
    next.replaceChildren();
    nextHeading.hidden=next.hidden=!!b.ended;
    if(!b.ended){
      queue.forEach((m,i)=>{
        const state=finished(m)?'완료':m.restPass?'보류':!b.paused&&b.operationStarted&&ready(m)?'준비':'대기';
        const label=(m.round&&!commonRound?m.round+'R ':'')+(m.court?m.court+'코트':(i+1)+'번');
        row(next,label+(m.num?' · '+m.num+'번':'')+' '+state,m,m.restPass?'cb-hold':state==='준비'?'cb-ready':'');
      });
      if(!queue.length&&standalone?.soundCheck){
        nextHeading.textContent='호명 연습';
        next.textContent='코트별로 한 번씩 호명합니다. 다시 들으려면 코트 번호를 누르세요.';
      }else if(!queue.length)next.textContent=b.finishMode?'새로 배정할 경기가 없습니다.':'다음 대진을 기다리고 있습니다.';
    }
    updateStatus();
  }
  function play(requested){
    if(announcer?.playing()){
      stopVoice();
      if(!requested)return updateStatus();
    }
    const rows=updateStatus();
    if(!rows||!announcer)return;
    const choice=requested?announcer.choose(choices(true),requested):defaultCall(rows);
    if(choice){announcer.toggle(choice);call.disabled=false;}
  }
  call.onclick=()=>play();
  async function release(handle){
    try{await handle?.release();}catch{}
  }
  async function wake(){
    if(!navigator.wakeLock||lock||requesting||!dialog.open||document.hidden)return;
    requesting=true;
    try{
      const held=await navigator.wakeLock.request('screen');
      if(!dialog.open||document.hidden)return release(held);
      lock=held;
      held.addEventListener('release',()=>{if(lock===held)lock=null;});
    }catch{}finally{requesting=false;}
  }
  function cleanup(){
    if(dialog.open)return;
    stopVoice();
    clearInterval(watch);
    release(lock);lock=null;
    action.remove();action.onclick=null;
    for(const part of [title,status,sub,now,next])part.replaceChildren();
    if(standalone){
      const done=standalone.onClose;
      latest=standalone=null;
      done?.();
    }
  }
  function clear(){
    latest=standalone=null;failure='';
    open.remove();
    if(dialog.open)dialog.close();
    cleanup();
  }
  open.onclick=()=>{
    if(!latest||dialog.open)return;
    dialog.showModal();
    dialog.scrollTop=0;
    paint();if(!audience)wake();
    watch=setInterval(updateStatus,5000);
  };
  close.onclick=()=>{dialog.close();cleanup();};
  dialog.onclose=cleanup;
  document.addEventListener('visibilitychange',()=>{
    if(!dialog.open)return;
    if(document.hidden){release(lock);lock=null;}
    else if(!audience)wake();
    updateStatus();
  });
  window.addEventListener('pagehide',clear);
  globalThis.clubBoardView={
    audio:announcer?.device,
    render(element,data,audio){
      if(!data?.board||data.operator||data.session)return clear();
      if(standalone)clear();
      const memberAudio=typeof audio?.lines==='function'?{key:audio.key,lines:audio.lines}:null;
      latest={board:data.board,clubName:data.clubName,gameDate:data.gameDate,memberAudio};updated=Date.now();
      element.prepend(open);
      paint();
    },
    show(data,options={}){
      if(!data?.board||data.operator||data.session)return clear();
      standalone=options;
      latest={board:data.board,clubName:data.clubName,gameDate:data.gameDate};
      failure='';updated=Date.now();
      action.disabled=false;
      action.className='';
      if(options.onStep){
        action.textContent=data.board.ended?'처음부터 연습':data.board.next?.length?'다음 라운드':'연습 마치기';
        action.onclick=options.onStep;
        head.append(action);head.append(close);
      }else if(typeof options.onVoice==='function'){
        action.className='cb-voice';
        action.textContent='AI 지시';
        action.onclick=()=>{
          if(!dialog.open||standalone!==options||failure)return;
          updateStatus();
          if(action.disabled)return;
          stopVoice();
          options.onVoice();
        };
        if(action.nextSibling!==close){head.append(action);head.append(close);}
      }else if(typeof options.onLogin==='function'){
        action.textContent=options.loginLabel||'로그인';
        action.onclick=()=>{
          if(dialog.open&&standalone===options&&!failure)options.onLogin();
        };
        if(action.nextSibling!==close){head.append(action);head.append(close);}
      }else {action.remove();action.onclick=null;}
      if(dialog.open)paint();
      else open.onclick();
    },
    failed(message){
      if(!dialog.open||!standalone)return;
      failure=message;
      now.replaceChildren();next.replaceChildren();
      title.textContent='민턴 대진판';
      sub.textContent='';nowHeading.textContent='대진 확인 중';
      nextHeading.hidden=next.hidden=true;
      action.className='';
      action.textContent='다시 확인';
      action.onclick=standalone.onRetry;
      head.append(action);head.append(close);
      updateStatus();action.disabled=false;
    },
    announce(court){
      if(!dialog.open||!latest)return;
      if(!court)return play();
      const rows=choices(true);
      const row=rows.find(c=>c.m?.court===court);
      if(row)play(row.phrase);
    },
    clear
  };
})();
