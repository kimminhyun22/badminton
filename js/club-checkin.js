// Club games only. The legacy member-link flow keeps its own identity and controls.
(function(){
  'use strict';
  const page=globalThis.clubCheckin;
  if(!page||!/^C[0-9a-f]{32}$/.test(page.gameId)||page.gameId!==checkinId)return;
  const {gameId}=page;
  const el=id=>document.getElementById(id);
  const make=(parent,tag,text,cls)=>{
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    if(cls)node.className=cls;
    parent.append(node);
    return node;
  };
  const css=make(document.head,'style');
  css.textContent=`
    @media(min-width:700px){body.km-checkin-page main.wrap:has(.club-board:not([hidden])){width:min(94vw,1040px);max-width:1040px}}
    .club-account,.club-board{box-sizing:border-box;color:#16362f;overflow-wrap:anywhere;word-break:keep-all}
    .club-account{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
    .club-account h1{margin:0;font-size:clamp(19px,3vw,24px);line-height:1.4}
    .club-account p{font-size:14px;line-height:1.45;margin:4px 0;color:#405f54}
    .club-account button{border-radius:10px;border:1px solid #c0d8ce;background:white;color:#165140;cursor:pointer;
      min-height:44px;padding:9px 12px;font:700 15px system-ui;touch-action:manipulation}
    .club-account button:disabled{opacity:.55}
    .club-account button[hidden]{display:none!important}
    .club-account button.club-share{background:#fee96b;border-color:#f1db65;color:#322c17}
    .club-board h2{font-size:clamp(17px,2vw,24px);margin:16px 0 6px}
    .club-board p{line-height:1.5;margin:6px 0}
    .club-board .cb-row{display:grid;align-items:center;grid-template-columns:minmax(20%,auto) 1fr auto 1fr;
      gap:clamp(5px,1vw,14px);text-align:center;padding:12px 4px;border-bottom:1px solid #d5e8df;
      font:700 clamp(16px,2.6vw,32px)/1.4 system-ui}
    .club-board .cb-row b{text-align:left;color:#1b6c50;font-size:.85em}
    .club-board .cb-row small{font-size:max(12px,.72em);color:#46645b}
    .club-board .cb-hold{color:#6c716f;background:#f1f4f3}
    .club-board .cb-hold b{color:#805315}
    .club-board .cb-ready{background:#e6f6ed}
    .club-board[hidden]{display:none!important}
  `;
  const head=document.querySelector('.hero');
  head.classList.add('club-account');
  head.replaceChildren();
  const info=make(head,'div');
  const title=make(info,'h1','오늘 운동');
  const notice=make(info,'p','권한을 확인하고 있습니다.');
  notice.setAttribute('role','status');
  const staffButton=make(head,'button','임원 링크');
  staffButton.type='button';staffButton.hidden=true;
  const share=make(head,'button','회원용 공유');
  share.type='button';share.hidden=true;
  const button=make(head,'button','임원 Google 로그인');
  button.type='button';
  button.disabled=true;
  const board=make(document.querySelector('main.wrap'),'section',null,'panel club-board');
  board.hidden=true;
  const panel=el('officialPanel');
  el('lookupPanel').classList.add('hidden');
  el('players').replaceChildren();

  let auth,authApi,call,user,sequence=0,reading=false,stopped=false;
  const prefix='minton_day_v1_';
  function credential(){
    try{
      const value=JSON.parse(localStorage.getItem(prefix+gameId));
      if(!/^[0-9a-f]{32}$/.test(value?.passId))return null;
      const device=localStorage.getItem(prefix+value.passId);
      if(!/^[0-9a-f]{64}$/.test(device))return null;
      return {passId:value.passId,device};
    }catch{return null;}
  }
  const staffKey='minton_game_staff_'+gameId;
  const hex=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
  const fragment=()=>new URLSearchParams((location.hash||'').slice(1));
  const invitePresent=fragment().has('staff');
  let invite=invitePresent?fragment().get('staff'):null;
  if(invitePresent){
    try{history.replaceState(null,'',location.pathname+'?id='+gameId);}catch{}
  }
  function storedStaff(){
    for(const container of ['sessionStorage','localStorage']){
      try{
        const raw=window[container]?.getItem(staffKey);
        if(!raw)continue;
        const s=JSON.parse(raw);
        if(hex(s?.key)&&hex(s?.proof))return {key:s.key,proof:s.proof};
      }catch{}
    }
    return null;
  }
  let staff=invitePresent?null:storedStaff();
  let pass=invitePresent||staff?null:credential();
  let publicView,memberAudio,joining=false,authority=0;
  function loadModule(name,globalName){
    if(globalThis[globalName])return Promise.resolve(globalThis[globalName]);
    return new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='js/'+name+'.js?v='+APP_VERSION;
      script.onload=()=>globalThis[globalName]?resolve(globalThis[globalName]):reject(Error(name));
      script.onerror=reject;document.head.append(script);
    });
  }
  loadModule('club-board','clubBoardView').then(ui=>{
    if(publicView&&!board.hidden)ui.render(board,publicView,memberAudio);
  }).catch(()=>{});
  window.addEventListener('hashchange',()=>{
    if(fragment().has('staff')){stopped=true;reset();location.reload();}
  });
  function endStaff(){
    const previous=staff;
    staff=null;passEnded=true;staffEnded=true;invite=null;
    reset();
    for(const container of ['sessionStorage','localStorage']){
      try{
        const storage=window[container];
        if(JSON.parse(storage.getItem(staffKey))?.proof===previous?.proof)storage.removeItem(staffKey);
      }catch{}
    }
    notice.textContent='임원 운영이 종료됐습니다. 다시 운영하려면 오늘 임원 링크를 열어 주세요.';
    button.hidden=true;
    KokMemberLink.ready();
  }
  function chooseName(){
    if(joining||invite===null||!call||!current()||stopped)return;
    joining=true;
    const id=authority,token=invite;
    const valid=()=>id===authority&&invite===token&&current()&&!stopped;
    button.hidden=true;staffButton.hidden=false;staffButton.textContent='임원 이름 선택';
    notice.textContent='임원방에서 받은 링크입니다. 본인 이름을 선택하세요.';
    KokMemberLink.ready();
    loadModule('club-staff','clubStaffUI').then(ui=>{
      if(!valid())return;
      return ui.join({gameId,token,call,valid,finish:value=>{
        if(!valid()||!hex(value?.key)||!hex(value?.proof))return;
        staff={key:value.key,proof:value.proof};
        for(const k of ['sessionStorage','localStorage']){
          try{window[k].setItem(staffKey,JSON.stringify(staff));}catch{}
        }
        invite=null;reset();return read();
      }});
    }).catch(()=>{if(valid())notice.textContent='임원 이름 선택을 다시 눌러 주세요.';});
  }
  staffButton.onclick=async()=>{
    if(invite!==null){joining=false;return chooseName();}
    if(!canOperate())return;
    if(staff){endStaff();return;}
    const id=authority,scope=page.scope;
    const valid=()=>id===authority&&page.scope===scope&&!staff&&canOperate();
    try{
      const ui=await loadModule('club-staff','clubStaffUI');
      if(valid())await ui.manage({gameId,scope,send:request,valid});
    }catch{if(valid())toast('임원 링크를 열지 못했습니다. 다시 눌러 주세요.');}
  };
  let passEnded=false,staffEnded=false;
  const current=()=>user?.uid===auth?.currentUser?.uid;
  const request=data=>call(staff?{...data,staffPass:staff}:pass?{...data,dayPass:pass}:data);
  function endPass(){
    const previous=pass;
    pass=null;passEnded=true;
    reset();
    try{
      if(credential()?.passId===previous.passId){
        localStorage.removeItem(prefix+gameId);
        localStorage.removeItem(prefix+previous.passId);
      }
    }catch{}
    notice.textContent='하루 위임이 종료됐습니다.';
    button.hidden=true;
  }
  const valid=n=>n===sequence&&current()&&!stopped;
  const canOperate=()=>!!(current()&&!passEnded&&(staff||pass||user?.uid)&&page.scope&&page.actor&&session&&!sessionExpired()&&!stopped);
  page.canOperate=canOperate;

  function clearPrivate(){
    ++authority;staffButton.hidden=true;
    globalThis.clubStaffUI?.clear();
    share.hidden=true;
    page.actor=null;page.scope='';page.gameDate='';
    session=null;officialRequests=[];sendingKey='';
    officialOverviewFilter='';officialOverviewMode='';officialPartnerPickId='';
    clearLastComplete();
    closeOfficialReplacePicker();closeCourtCompletePicker();globalThis.closeOfficialCourtMenu?.();
    for(const id of ['guestProfileDialog','fieldBoard','fieldDialog','officialTaskDialog']){
      const modal=el(id);
      if(modal?.open)modal.close();
    }
    for(const id of ['fieldInput','officialStatusSearch'])el(id).value='';
    for(const id of ['officialTaskList','replacePickerList','completePickerList','fieldNow','fieldNext','fieldError','toast',
      'replacePickerSub','replacePickerTitle','guestProfileTitle','guestProfileNotice','officialStatusNotice']){
      el(id)?.replaceChildren();
    }
    const guest=el('guestProfileForm');
    guest.reset();guest.oninput=null;
    for(const key of ['actor','target','expectedGender','expectedGrade'])delete guest.dataset[key];
    el('guestProfileRename').onclick=null;
    panel.replaceChildren();panel.classList.add('hidden');
    el('eventPanel').replaceChildren();el('eventPanel').classList.add('hidden');
    el('officialQuickMenu').hidden=true;
    notice.textContent='권한을 확인하고 있습니다.';
    globalThis.fieldDeskConnection?.(false);
  }

  function publicBoard(data){
    const b=data.board;
    const active=b.active||[],next=b.next||[];
    const ids=new Set([...(b.operatingCourtIds||[]),...active.map(m=>m.court)]);
    if(!b.operatingCourtIds?.length){
      for(let i=1;i<=Math.min(12,b.courts);i++)ids.add(i);
    }
    const line=(label,m,style='')=>{
      const row=make(board,'div',null,'cb-row '+style);
      make(row,'b',label);
      if(!m){make(row,'span','비어 있음');return;}
      make(row,'span',m.t1.join(' · '));
      make(row,'small','대');
      make(row,'span',m.t2.join(' · '));
    };
    board.replaceChildren();
    const now=b.paused?'일시 정지':b.finishMode?'운동 마무리':b.operationStarted?'진행 중':'운동 준비 중';
    const badge=el('memberPageState');
    badge.textContent=now;
    badge.className='km-member-state '+(b.operationStarted&&!b.paused&&!b.finishMode?'live':'ready');
    make(board,'p',active.length+'경기 진행 · '+Number(b.completed||0)+'경기 완료');
    make(board,'h2','코트 현황');
    for(const court of [...ids].sort((a,b)=>a-b))line(court+'코트',active.find(m=>m.court===court));
    make(board,'h2','다음 대진');
    if(!next.length)make(board,'p',b.finishMode?'새로 배정할 경기가 없습니다.':'다음 대진이 정해지면 여기에 표시합니다.');
    next.forEach((m,i)=>{
      const ready=m.ready&&!b.paused&&!m.restPass;
      line((i+1)+'번 '+(m.restPass?'보류':ready?'준비':'대기'),m,m.restPass?'cb-hold':ready?'cb-ready':'');
    });
    board.hidden=false;
    publicView=data;
    globalThis.clubBoardView?.render(board,data,memberAudio);
  }
  page.render=()=>{
    if(!canOperate())return;
    renderMemberPageState();
    if(!session.event.operationStarted)el('memberPageState').textContent='운동 준비 중';
    renderOfficialQuickMenu();
    renderEvent();
    renderOperatorPanel(panel,page.actor);
    refreshOfficialConnection();
  };
  function refreshOpenRoster(){
    if(typeof _officialReplaceCtx==='undefined'||_officialReplaceCtx?.kind!=='rosterSetup')return;
    const prior=_officialReplaceCtx;
    openOfficialRosterPick(prior.actorId);
    const next=_officialReplaceCtx;
    if(next===prior)return closeOfficialReplacePicker(); // No candidates remain.
    if(next?.kind!=='rosterSetup')return;
    next.picked=prior.picked.filter(id=>next.candidates.some(c=>c.id===id&&
      prior.candidates.some(old=>old.id===id&&old.name===c.name)));
    _officialRosterPickRender();
  }
  function accept(data){
    if(data.operator!==true){
      if(data.operator!==false||!data.board)throw Error('invalid view');
      const revoked=!!page.actor;
      if(revoked)clearPrivate();
      const note=passEnded?'하루 위임이 종료됐습니다. ':revoked?'운영 권한이 해제됐습니다. ':user?'이 계정은 조회만 가능합니다. ':'';
      notice.textContent=note+'현황 조회 · '+new Date().toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'})+' 확인';
      publicBoard(data);
    }else{
      const a=data.actor,s=data.session;
      if(passEnded||(!staff&&!pass&&!user?.uid)||!/^op_[0-9a-f]{16}$/.test(a?.id)||!/^[0-9a-f]{32}$/.test(data.scope)||
        s?.serverSessionId!==gameId||!s.event||!Array.isArray(s.players)||s.players.some(p=>p.id===a.id)||
        !(s.expiresAt>Date.now()))throw Error('invalid operator');
      if(page.actor&&(page.scope!==data.scope||page.actor.id!==a.id))clearPrivate();
      const changed=!page.actor||session.serverRevision!==s.serverRevision||session.updatedAt!==s.updatedAt;
      const rosterChanged=!!page.actor&&JSON.stringify(session.arrivalCandidates)!==JSON.stringify(s.arrivalCandidates);
      publicView=null;globalThis.clubBoardView?.clear();
      board.hidden=true;board.replaceChildren();
      page.actor={id:a.id,name:a.name,isClubOfficial:true,status:'rest'};
      page.gameDate=data.gameDate;page.scope=data.scope;
      session=s;
      session.capabilities={...s.capabilities,temporaryOfficialV1:false,officialSessionRolloverV1:false};
      officialRequests=data.requests||[];
      notice.textContent=a.name+(staff?' · 오늘 이 게임만 운영':pass?' · 오늘만 운영 · 자정에 종료':' · 운영 중 · 참가자는 따로 등록합니다.');
      const entrants=s.players.filter(p=>!p.registrationCancelled);
      if(entrants.length){
        const rated=entrants.filter(p=>Number.isFinite(p.skillRating)).length;
        notice.textContent+=' · 밸런스게임 '+rated+'명 · 기본 '+(entrants.length-rated)+'명';
      }
      share.hidden=false;staffButton.hidden=false;
      staffButton.textContent=staff?'임원 나가기':'임원 링크';
      if(changed||rosterChanged||data.receipt)page.render();
      if(rosterChanged&&!data.receipt?.ok)refreshOpenRoster();
      globalThis.fieldDeskConnection?.(true);
      if(changed&&s.event.operationStarted&&!s.event.finishMode&&!document.hidden&&
          !el('fieldBoard')?.open&&!new URLSearchParams(location.search).has('sample')){
        // Club links can start empty. Warm the real lineup after registration.
        globalThis.CourtCall?.warm?.({gameId},s.event)?.catch?.(()=>{});
      }
      if(pass&&changed){
        const key='minton_day_pick_'+gameId;
        let first=false;
        try{first=sessionStorage.getItem(key)==='1';sessionStorage.removeItem(key);}catch{}
        if(first&&!s.players.length&&!s.event.operationStarted&&s.arrivalCandidates?.length&&!el('fieldDialog')?.open){
          openOfficialRosterPick(a.id);
        }
      }
    }
    title.textContent=data.clubName+' · '+data.gameDate;
    button.disabled=false;
    button.hidden=!!pass||!!staff||passEnded;
    button.textContent=user?'로그아웃':'임원 Google 로그인';
    KokMemberLink.ready();
  }

  // An auth change, command or lost connection invalidates responses still in flight.
  function reset(){
    ++sequence;++authority;reading=false;joining=false;staffButton.hidden=true;
    globalThis.clubStaffUI?.clear();
    publicView=null;globalThis.clubBoardView?.clear();
    if(page.actor||session)clearPrivate();
    board.hidden=true;board.replaceChildren();
    share.hidden=true;
    renderMemberPageState();
  }
  function fail(error){
    reset();
    stopped=error?.code==='functions/not-found';
    KokMemberLink.show(stopped?'expired':'connection','운동');
  }
  async function read(){
    if(stopped||staffEnded||passEnded&&user||!call||user===undefined||!current()||reading||sendingKey||document.hidden)return;
    if(invite!==null)return chooseName();
    const n=++sequence;
    reading=true;
    try{
      const data=await request({action:'view',gameId});
      if(valid(n))accept(data);
    }catch(e){
      if(!valid(n))return;
      if(staff&&['functions/permission-denied','functions/unauthenticated','functions/not-found'].includes(e?.code))return endStaff();
      if(pass&&['functions/permission-denied','functions/unauthenticated','functions/not-found'].includes(e?.code)){
        endPass();
        if(e.code==='functions/not-found')return fail(e);
        // Never switch to a different operator on the same borrowed device.
        if(!user)return read();
        return;
      }
      fail(e);
    }finally{if(n===sequence)reading=false;}
  }
  page.command=async(command,successText,voiceCorrection,onApplied)=>{
    if(!canOperate()||sendingKey||navigator.onLine===false||command.actorPlayerId!==page.actor.id||
      ['official-session-rollover','official-temporary-grant','official-temporary-revoke'].includes(command.type))return false;
    const n=++sequence;
    reading=false;
    sendingKey='official_'+command.type;
    refreshOfficialConnection();
    try{
      const response=await request({action:'command',gameId,scope:page.scope,command,...(voiceCorrection?{voiceCorrection}:{})});
      if(!valid(n))return false;
      sendingKey='';
      const same=response.operator&&response.scope===page.scope&&response.actor?.id===page.actor.id;
      accept(response);
      if(!same)return false;
      const receipt=response.receipt;
      if(receipt?.status!=='applied'){
        toast(receipt?.reason||'처리 결과를 확인할 수 없습니다. 현재 대진을 확인하세요.');
        return false;
      }
      onApplied?.(receipt);
      if(command.type==='official-queue-regenerate'&&receipt.serverResult?.queueRegenerate?.unchanged){
        toast('새로 짠 대진이 같아 기존 대진과 순서를 유지했습니다.');
      }else if(command.type==='official-partner-reservation'){
        const warning=officialPairReceiptWarning(command,receipt);
        if(warning){toast(warning);return true;}
        toast(successText+(receipt.serverResult?.queueApplied?' · 현재 대진 순서에서 반영됨':' · 대진 반영 대기'));
      }else toast(successText+' · 바로 반영됨');
      return true;
    }catch(e){
      if(!valid(n))return false;
      if(staff&&['functions/permission-denied','functions/unauthenticated','functions/not-found'].includes(e?.code)){endStaff();return false;}
      if(e?.code==='functions/not-found'){if(pass)endPass();fail(e);return false;}
      reset();
      const denied=['functions/permission-denied','functions/unauthenticated'].includes(e?.code);
      toast(denied?'운영 권한을 다시 확인합니다.':'처리 결과가 불확실합니다. 최신 대진을 확인한 뒤 진행하세요.');
      // A command may already have reached the server. Only refresh the view.
      await read();
      return false;
    }finally{
      if(n===sequence){sendingKey='';refreshOfficialConnection();}
    }
  };
  share.classList.add('club-share');
  share.onclick=async()=>{
    if(!canOperate())return;
    const url=new URL('checkin.html?id='+gameId,location.href).href;
    if(navigator.share){
      try{await navigator.share({title:'민턴LIVE · 오늘 대진',url});return;}
      catch(e){if(e.name==='AbortError')return;}
    }
    if(!canOperate())return;
    try{await navigator.clipboard.writeText(url);toast('회원용 대진 링크를 복사했습니다.');}
    catch{window.prompt('회원용 대진 링크를 복사해 주세요.',url);}
  };
  button.onclick=async()=>{
    if(button.disabled)return;
    button.disabled=true;
    if(user){
      reset();user=undefined;
      try{await authApi.signOut(auth);}
      catch{
        notice.textContent='로그아웃 실패 · 연결을 확인하고 다시 눌러 주세요.';
        user=auth.currentUser;button.disabled=false;
      }
    }else{
      try{
        const provider=new authApi.GoogleAuthProvider();
        provider.setCustomParameters({prompt:'select_account'});
        await authApi.signInWithPopup(auth,provider);
      }catch(e){
        notice.textContent=e?.code==='auth/popup-closed-by-user'?'로그인을 취소했습니다.':'Safari 또는 Chrome에서 로그인 창을 허용해 주세요.';
        button.disabled=false;
      }
    }
  };
  async function start(){
    const root='https://www.gstatic.com/firebasejs/10.12.0/';
    const appApi=await import(root+'firebase-app.js');
    authApi=await import(root+'firebase-auth.js');
    const functionsApi=await import(root+'firebase-functions.js');
    const app=appApi.getApps().find(a=>a.name==='roster-cloud')||
      appApi.initializeApp(FB_CONFIG,'roster-cloud');
    auth=authApi.getAuth(app);
    const fn=functionsApi.httpsCallable(functionsApi.getFunctions(app,'us-central1'),'dailyClubGame',{timeout:10000});
    call=async data=>(await fn(data)).data;
    // A public club board can fetch the visible line only. In particular, do
    // not route this through request() which attaches an officer's pass.
    const voiceLines=()=>functionsApi.httpsCallable(functionsApi.getFunctions(app,'us-central1'),'courtVoiceLine',{timeout:105000});
    memberAudio={key:gameId,lines:async rows=>{
      const id=authority;
      const ready=()=>id===authority&&current()&&!page.actor&&!board.hidden&&!document.hidden&&
        navigator.onLine!==false&&publicView?.operator===false&&publicView.board.operationStarted&&!publicView.board.ended;
      if(!ready())throw Error('board');
      const result=await voiceLines()({gameId,rows});
      if(!ready())throw Error('board');
      return result.data;
    }};
    page.broadcast=async (data,lines=false)=>{
      if(!canOperate()||navigator.onLine===false)throw Error('operator');
      const id=authority,scope=page.scope,actorId=page.actor.id;
      const send=lines?voiceLines():functionsApi.httpsCallable(functionsApi.getFunctions(app,'us-central1'),'courtBroadcast',{timeout:15000});
      const result=await send({...data,mode:'daily',gameId,scope,actorId,...(staff?{staffPass:staff}:pass?{dayPass:pass}:{})});
      if(id!==authority||!canOperate()||scope!==page.scope||actorId!==page.actor.id)throw Error('operator');
      return result.data;
    };
    page.interpret=async (text,prior,learning,task)=>{
      if(!canOperate()||sendingKey||navigator.onLine===false)return null;
      const id=authority,scope=page.scope,actorId=page.actor.id;
      const ask=functionsApi.httpsCallable(functionsApi.getFunctions(app,'us-central1'),'interpretVoiceDesk',{timeout:18000});
      const result=await ask({mode:'daily',gameId,scope,actorId,text,...(task?{task}:{}),...(prior?.length?{prior}:{}),
        ...(learning===true?{learning:true}:{}),...(staff?{staffPass:staff}:pass?{dayPass:pass}:{})});
      if(id!==authority||!canOperate()||scope!==page.scope||actorId!==page.actor.id)return null;
      return result.data;
    };
    authApi.onAuthStateChanged(auth,account=>{
      reset();user=account;
      button.disabled=true;
      read();
    },fail);
    window.addEventListener('offline',()=>{if(!stopped)fail();});
    window.addEventListener('online',read);
    window.addEventListener('pagehide',reset);
    window.addEventListener('pageshow',read);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)read();});
    setInterval(read,10000);
    setInterval(()=>{
      if(!page.actor)return;
      if(sessionExpired()){
        if(staff){endStaff();return;}
        if(pass){endPass();read();return;}
        fail({code:'functions/not-found'});return;
      }
      if(!current()){reset();return;}
      if(!document.hidden)refreshLiveTimers();
    },1000);
  }
  start().catch(fail);
})();
