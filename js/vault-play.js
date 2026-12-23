// Private operator links use the existing game controls but never attach to live/*.
(function(){
  'use strict';
  const params=new URLSearchParams(location.search);
  const gameId=params.get('id'),owner=params.get('owner')==='1';
  const team=typeof _vaultTeamId!=='undefined'&&_vaultTeamId;
  const page=team?{gameId,actor:null,scope:''}:globalThis.clubCheckin;
  const el=id=>document.getElementById(id);
  const key='minton_operator_tab_'+gameId;
  const memberOk=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id);
  const tokenOk=t=>typeof t==='string'&&/^[a-f0-9]{64}$/.test(t);
  const invalid=()=>KokMemberLink.show('invalid','경기');
  const fragment=location.hash;
  if(fragment){
    try{history.replaceState(null,'',location.pathname+location.search);}catch{return invalid();}
  }
  if(!page||gameId!==page.gameId||!(team?/^P[a-f0-9]{32}$/:/^N[a-f0-9]{32}$/).test(gameId)||
     params.getAll('id').length!==1||params.getAll('owner').length>1||
     params.has('sample')||params.has('owner')&&!owner||owner&&fragment)return invalid();
  let token='',memberId='',fromBand=false;
  function forget(){
    token=memberId='';
    try{sessionStorage.removeItem(key);}catch{}
  }
  function remember(){
    if(!owner)try{sessionStorage.setItem(key,JSON.stringify({token,memberId,...(fromBand?{fromBand:true}:{})}));}catch{}
  }
  if(!owner){
    let saved;
    try{saved=JSON.parse(sessionStorage.getItem(key));}catch{}
    if(fragment&&!/^#staff=[a-f0-9]{64}$/.test(fragment)){forget();return invalid();}
    token=fragment?fragment.slice(7):saved?.token;
    if(!tokenOk(token)){forget();return invalid();}
    if(saved?.token===token&&memberOk(saved.memberId)){memberId=saved.memberId;fromBand=!fragment&&saved.fromBand===true;}
    remember(); // Keep the invitation only in this tab, including during a service worker reload.
  }
  const member=fromBand&&/^mb_[a-f0-9]{32}$/.test(memberId);
  let partyRevision=0,candidateVersion=0;
  globalThis.VaultPlay=page;
  function add(parent,tag,text){
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    parent.append(node);
    return node;
  }
  const style=add(document.head,'style');
  style.textContent=`
    #vaultAccount{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;
      box-sizing:border-box;background:#fff;color:#222226;max-width:820px;padding:12px 16px;margin:12px auto;
      border-radius:16px;font:600 15px/1.5 system-ui;overflow-wrap:anywhere;word-break:keep-all}
    #vaultAccount div{flex:1 1 195px}
    #vaultAccount small{display:block;color:#585861;font:500 14px/1.5 system-ui}
    #vaultAccount button{min-height:44px;padding:10px 14px;border:1px solid #ff8229;border-radius:12px;
      background:#fff;color:#242429;font:650 15px system-ui;cursor:pointer;touch-action:manipulation}
    #vaultAccount button[hidden]{display:none!important}
    #vaultAccount button.primary{color:white;background:#26262b}
    body.vault-locked>:not(header,#vaultAccount,#memberLinkNotice,script,style){display:none!important}
  `;
  document.body.classList.add('vault-play','vault-locked');
  const head=document.createElement('section');
  head.id='vaultAccount';
  document.querySelector('.km-member-appbar').after(head);
  const topBar=document.querySelector('.km-member-appbar-inner');
  const wide=window.matchMedia?.('(min-width: 768px)');
  function placeAccount(){
    const inline=wide?.matches&&page.actor&&topBar;
    if(inline){if(head.parentNode!==topBar)topBar.append(head);}
    else if(head.parentNode===topBar)document.querySelector('.km-member-appbar').after(head);
  }
  wide?.addEventListener?.('change',placeAccount);
  const info=add(head,'div'),title=add(info,'strong','클라우드 경기'),note=add(info,'small','권한을 확인하고 있습니다.');
  note.setAttribute('role','status');
  const button=add(head,'button');
  button.type='button';button.hidden=true;
  const share=add(head,'button','공유');
  share.type='button';share.hidden=true;
  share.onclick=()=>{if(owner&&canOperate())location.assign('vault.html?share='+encodeURIComponent(gameId));};
  if(team)content.replaceChildren();
  else{
    document.querySelector('.hero').remove();
    el('lookupPanel').classList.add('hidden');
  }
  let auth,user,authApi,call,revision=-1,expires=0,start=0;
  let epoch=0,readId=0,reading=false,busy=false,stopped=false,choosing=false;
  const current=()=>owner?!!user&&user.uid===auth?.currentUser?.uid:tokenOk(token);
  const canView=()=>!stopped&&current()&&!!page.scope&&Date.now()<expires&&navigator.onLine!==false;
  const canOperate=()=>canView()&&!!page.actor;
  const credential=()=>owner?{}:{token,memberId};
  const code=e=>String(e?.code||'').replace(/^functions\//,'');
  const denied=e=>['permission-denied','unauthenticated','not-found'].includes(code(e));
  const state=el('memberPageState');
  function notice(message,label,handler,primary=true){
    note.textContent=message;
    button.hidden=!label;
    button.className=primary?'primary':'';
    button.disabled=false;
    button.textContent=label||'';
    button.onclick=handler||null;
    KokMemberLink.ready();
  }
  function clear(){
    share.hidden=true;
    epoch++;readId++;reading=busy=choosing=false;
    revision=-1;expires=start=0;
    page.actor=page.player=page.session=null;partyRevision=candidateVersion=0;page.scope=page.gameDate='';placeAccount();
    document.body.classList.add('vault-locked');
    title.textContent='클라우드 경기';
    state.textContent='확인 중';state.className='km-member-state';
    if(team){
      _latestLiveData=window._lastLiveData=window._rosterData=null;
      window._liveLate=window._liveParty={};
      _teamGrantName=_teamOfficialOverviewFilter='';
      content.replaceChildren();
      window.vaultTeamConnection?.(false);
      globalThis.clubBoardView?.clear();
      for(const id of ['teamResultPanel','teamSubstitutePanel','teamSwapPicker','fieldRosterDialog'])el(id)?.remove();
      if(el('teamDesk')?.open)el('teamDesk').close();
      for(const id of ['teamDeskOwner','teamDeskPreview','teamDeskStatus','teamDeskShort'])el(id)?.replaceChildren();
      for(const id of ['teamDeskInput','teamDeskLocks'])el(id).value='';
    }else{
      session=null;partyResponses={};officialRequests=[];sendingKey='';
      officialOverviewFilter=officialOverviewMode=officialPartnerPickId='';
      clearLastComplete();
      closeOfficialReplacePicker();closeCourtCompletePicker();globalThis.closeOfficialCourtMenu?.();
      for(const id of ['guestProfileDialog','fieldBoard','fieldDialog','officialTaskDialog']){
        if(el(id)?.open)el(id).close();
      }
      for(const id of ['fieldInput','officialStatusSearch'])el(id).value='';
      for(const id of ['officialTaskList','replacePickerList','completePickerList','fieldNow','fieldNext','fieldError','toast',
        'replacePickerSub','replacePickerTitle','guestProfileTitle','guestProfileNotice','officialStatusNotice',
        'officialPanel','eventPanel','myCard','players','afterPartyPanel','voteSummary'])el(id)?.replaceChildren();
      el('lookupPanel').classList.add('hidden');
      const form=el('guestProfileForm');
      form.reset();form.oninput=null;
      for(const k of ['actor','target','expectedGender','expectedGrade'])delete form.dataset[k];
      el('guestProfileRename').onclick=null;
      el('officialQuickMenu').hidden=true;
      globalThis.fieldDeskConnection?.(false);
    }
  }
  function end(message){
    stopped=true;
    if(!owner)forget();
    clear();
    state.textContent='운영 종료';
    notice(message,owner?'내 경기':null,owner?()=>location.assign('vault.html'):null);
  }
  function failure(error){
    if(denied(error))return end(owner?'계정과 경기 운영 권한을 확인해 주세요.':'운영 권한이 만료되거나 회수되었습니다. 관리자에게 확인하세요.');
    clear();
    notice('연결하지 못했습니다. 인터넷 연결을 확인해 주세요.','다시 연결',read);
  }
  async function login(){
    button.disabled=true;
    try{
      const provider=new authApi.GoogleAuthProvider();
      provider.setCustomParameters({prompt:'select_account'});
      await authApi.signInWithPopup(auth,provider);
    }catch{
      if(!stopped&&!current())notice('Safari 또는 Chrome에서 로그인 창을 허용해 주세요.','Google로 로그인',login);
    }
  }
  async function leave(){
    if(!owner){
      end('로그아웃했습니다.');
      if(fromBand)location.replace('vault-board.html?id='+encodeURIComponent(gameId)+'&band=1');
      return;
    }
    clear();user=null;
    notice('로그아웃 중입니다.');
    try{await authApi.signOut(auth);}
    catch{notice('로그아웃하지 못했습니다.','다시 로그아웃',leave);}
  }
  page.canOperate=canOperate;
  page.leave=leave;
  page.viewer=()=>canView()?(page.player?{n:page.player.n,team:page.player.team,partnerName:page.player.partnerName,
    ...page.actor,operatorOnly:false}:page.actor?{...page.actor,n:page.actor.name,operatorOnly:true}:null):null;
  page.render=()=>{
    if(!canView())return;
    if(team){
      const ended=_liveFinished(_latestLiveData);
      state.textContent=ended?'경기 종료':'LIVE';
      state.className='km-member-state '+(ended?'done':'live');
      render(_latestLiveData);
    }else{
      renderVaultDaily();
    }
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
    const a=data?.actor,s=data?.session;
    if(data?.operator!==!member||(member?a?.id!==memberId:!/^op_[a-f0-9]{16}$/.test(a?.id))||!a?.name||
       !/^[a-f0-9]{32}$/.test(data.scope)||!Number.isSafeInteger(data.revision)||data.revision<0||
       !(s?.expiresAt>Date.now())||(team?s.matchMode!=='team'||!Array.isArray(s.matches):
       s.serverSessionId!==gameId||!s.event||!Array.isArray(s.players)||s.players.some(p=>p.id===a.id))||
       (page.scope&&(page.actor&&page.actor.id!==a.id||page.scope!==data.scope||data.revision<revision||(data.partyRevision||0)<partyRevision))){
      return end('운영 권한 또는 경기가 변경되었습니다. 현재 경기 링크를 다시 열어 주세요.');
    }
    const changed=revision!==data.revision||partyRevision!==(data.partyRevision||0);
    const refreshed=!!page.actor&&JSON.stringify(page.session?.arrivalCandidates)!==JSON.stringify(s.arrivalCandidates);
    candidateVersion=data.candidateVersion||0;
    partyRevision=data.partyRevision||0;
    page.session=s;
    const candidates=owner?[]:(team?['blue','red'].flatMap(side=>(s.members?.[side]||[]).map(p=>({...p,team:side}))):s.players)
      .filter(p=>!p.registrationCancelled&&(team?p.n:p.name)===a.name);
    page.player=candidates.length===1?candidates[0]:null;
    if(member&&!page.player)return end('참가자 명단이 변경되었습니다. 링크를 다시 열어 주세요.');
    page.memberActions=!member||data.memberActions===true;
    revision=data.revision;expires=s.expiresAt;start=s.matchStartedAt;
    page.actor=member?null:{id:a.id,name:a.name,isClubOfficial:true,status:'rest'};
    page.scope=data.scope;page.gameDate=data.gameDate;
    if(team)_latestLiveData=s;
    else{
      session=s;
      partyResponses=s.party||{};
      session.capabilities={...s.capabilities,afterPartyV1:page.memberActions,memberStatusServerV1:page.memberActions,temporaryOfficialV1:false,officialSessionRolloverV1:false};
      officialRequests=data.requests||[];
    }
    document.body.classList.remove('vault-locked');
    title.textContent=s.title||data.clubName;
    share.hidden=!owner;placeAccount();
    notice(owner?'관리자':a.name+(member?'':' · 운영'),'로그아웃',leave,false);
    remember();
    if(changed||data.receipt||refreshed)page.render();
    if(refreshed&&!data.receipt&&!member){
      if(team)el('fieldRosterDialog')?.refreshMembers?.();
      else refreshOpenRoster();
    }
    if(member)return;
    if(team)window.vaultTeamConnection?.(true);
    else globalThis.fieldDeskConnection?.(true);
  }
  async function read(){
    if(stopped||!call||reading||busy||choosing||document.hidden||!current())return;
    if(navigator.onLine===false)return failure();
    const id=++readId;
    reading=true;
    try{
      if(!owner&&!memberId){
        const info=await call('mintonVault',{action:'identity',gameId,token});
        if(id!==readId||!current())return;
        if(!memberOk(info?.memberId)||!info?.name)return end('임원 링크를 다시 확인해 주세요.');
        choosing=true;
        title.textContent=info.title||'클라우드 경기';
        state.textContent='임원 선택';
        notice('본인 이름을 눌러 운영을 시작하세요.',info.name+' 님으로 시작',()=>{
          if(!choosing||id!==readId||!current())return;
          memberId=info.memberId;choosing=false;
          notice('운영 권한을 확인하고 있습니다.');
          return read();
        });
        return;
      }
      const data=await call('mintonVault',{action:'view',gameId,...credential(),
        ...(page.scope?{knownRevision:revision,partyRevision,candidateVersion,scope:page.scope}:{})});
      if(id!==readId||!current())return;
      if(data?.unchanged===true&&canView()&&data.revision===revision)return;
      accept(data);
    }catch(error){if(id===readId)failure(error);}
    finally{if(id===readId)reading=false;}
  }
  async function changeMember(action,target,fields){
    if(!canView()||!page.memberActions||busy||document.hidden)return {ok:false,reason:'현재 경기와 연결 상태를 확인하세요.'};
    const id=epoch;
    busy=true;readId++;reading=false;
    try{
      const data=await call('mintonVault',{action,gameId,...credential(),scope:page.scope,revision,partyRevision,target,...fields});
      if(id!==epoch||!current())return {ok:false,reason:'다시 입장해 주세요.'};
      accept(data);
      return data.receipt||{ok:false,reason:'현재 상태를 확인하세요.'};
    }catch(error){
      if(id===epoch){
        if(denied(error))failure(error);
        else{busy=false;await read();}
      }
      return {ok:false,reason:'변경 결과를 확인한 후 다시 눌러 주세요.'};
    }finally{if(id===epoch)busy=false;}
  }
  page.party=(target,attending)=>changeMember('memberParty',target,{attending});
  page.status=(target,status)=>changeMember('memberStatus',target,{status});
  async function submit(command){
    const failed=reason=>({ok:false,reason});
    if(!canOperate()||busy||document.hidden)return failed('현재 경기와 운영 권한을 확인하세요.');
    const id=epoch;
    busy=true;readId++;reading=false;
    if(!team){sendingKey='official_'+command.type;refreshOfficialConnection();}
    try{
      const data=await call('mintonVault',{action:'command',gameId,...credential(),scope:page.scope,revision,candidateVersion,command});
      if(id!==epoch||!current())return failed('운영 권한이 변경됐습니다.');
      if(!team)sendingKey='';
      accept(data);
      if(id!==epoch)return failed('경기 운영이 종료됐습니다.');
      return data.receipt||failed('최신 대진에서 결과를 확인하세요.');
    }catch(error){
      if(id!==epoch)return failed('현재 경기에서 다시 확인하세요.');
      if(denied(error)){failure(error);return failed('경기 운영 권한을 확인하세요.');}
      // A timeout can mean the write succeeded. Never replay a command on a newer revision.
      clear();
      await read();
      if(code(error)==='aborted'&&(command.candidateKey||command.candidateKeys))return failed('명부나 참가자가 변경됐습니다. 다시 선택해 주세요.');
      return failed(code(error)==='aborted'?'다른 기기에서 변경했습니다. 최신 대진을 확인하세요.':'처리 결과를 최신 대진에서 확인하세요.');
    }finally{
      if(id===epoch){busy=false;if(!team){sendingKey='';refreshOfficialConnection();}}
    }
  }
  page.submitTeam=async request=>{
    if(!team||request.liveId!==gameId||!page.scope||request.grantToken!==page.scope||
       request.command?.actorPlayerName!==page.actor?.name)throw Error('operator');
    return {data:await submit(request.command)};
  };
  page.command=async(command,successText,voiceCorrection,onApplied)=>{
    if(team||!canOperate()||sendingKey||command.actorPlayerId!==page.actor.id||
       ['official-session-rollover','official-temporary-grant','official-temporary-revoke'].includes(command.type))return false;
    const receipt=await submit(command);
    if(!canOperate())return false;
    if(!receipt.ok||receipt.status!=='applied'){
      toast(receipt.reason||'최신 대진을 확인하세요.');
      return false;
    }
    onApplied?.(receipt);
    const result=receipt.serverResult;
    if(command.type==='official-queue-regenerate'&&result?.queueRegenerate?.unchanged)toast('기존 대진과 순서를 유지했습니다.');
    else if(command.type==='official-partner-reservation')toast(successText+(result?.queueApplied?' · 대진 반영됨':' · 대진 반영 대기'));
    else toast(successText+' · 바로 반영됨');
    return true;
  };
  async function media(name,input,timeout){
    if(!canOperate()||document.hidden)throw Error('operator');
    const id=epoch;
    try{
      const result=await call(name,{...input,mode:team?'team':'daily',gameId,scope:page.scope,actorId:page.actor.id,
        ...(team?{start}:{}),...(owner?{}:{vaultToken:token,vaultMemberId:memberId})},timeout);
      if(id!==epoch||!canOperate())throw Error('operator');
      return result;
    }catch(error){
      if(id===epoch&&denied(error))read();
      throw error;
    }
  }
  page.interpret=(text,prior,learning,task)=>busy?null:media('vaultVoiceDesk',{text,...(task?{task}:{}),
    ...(prior?.length?{prior}:{}),...(learning?{learning:true}:{})},18000);
  page.broadcast=(data,lines=false)=>media(lines?'vaultVoiceLine':'vaultBroadcast',data,lines?105000:15000);
  async function init(){
    const root='https://www.gstatic.com/firebasejs/10.12.0/';
    const appApi=await import(root+'firebase-app.js');
    const functionsApi=await import(root+'firebase-functions.js');
    const app=appApi.getApps().find(a=>a.name==='roster-cloud')||appApi.initializeApp(FB_CONFIG,'roster-cloud');
    const server=functionsApi.getFunctions(app,'us-central1');
    call=async(name,data,timeout=12000)=>(await functionsApi.httpsCallable(server,name,{timeout})(data)).data;
    if(owner){
      authApi=await import(root+'firebase-auth.js');
      auth=authApi.getAuth(app);
      authApi.onAuthStateChanged(auth,account=>{
        clear();user=account;stopped=false;
        if(!user)return notice('경기를 저장한 Google 계정으로 로그인하세요.','Google로 로그인',login);
        notice('운영 권한을 확인하고 있습니다.');
        read();
      },failure);
    }else read();
    window.addEventListener('hashchange',()=>{
      if(location.hash){clear();location.reload();}
    });
    window.addEventListener('offline',()=>{if(!stopped&&current())failure();});
    window.addEventListener('online',read);
    window.addEventListener('pagehide',()=>{if(!stopped&&current()){clear();notice('운영 권한을 확인하고 있습니다.');}});
    window.addEventListener('pageshow',()=>{
      if(fromBand){
        let saved;
        try{saved=JSON.parse(sessionStorage.getItem(key));}catch{}
        // A cached operator page must not restore a previous user's identity.
        if(saved?.token!==token||saved?.memberId!==memberId){stopped=true;clear();return;}
      }
      read();
    });
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)read();});
    setInterval(read,5000);
    setInterval(()=>{
      if(!page.scope)return;
      if(!current()||expires<=Date.now())return end('경기 운영 권한이 만료되었습니다.');
      if(!team&&!document.hidden)refreshLiveTimers();
    },1000);
  }
  init().catch(()=>KokMemberLink.show('connection','경기'));
})();
