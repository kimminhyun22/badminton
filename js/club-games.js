(function(){
  'use strict';
  const hash='#club-games';
  let title,dialog,body,status,auth,authApi,call,connecting,account,epoch=0,selected='';
  function node(parent,tag,text,cls){
    const el=document.createElement(tag);
    if(text!=null)el.textContent=text;
    if(cls)el.className=cls;
    parent.append(el);
    return el;
  }
  function button(parent,label,action,cls){
    const el=node(parent,'button',label,cls);
    el.type='button';
    el.onclick=action;
    return el;
  }
  function note(text,error=false){
    status.className=error?'cg-error':'';
    status.textContent=text;
    status.hidden=!text;
  }
  function close(){
    stopRefresh();
    epoch++;
    selected='';
    body.setAttribute('aria-busy','false');
    body.setAttribute('data-review','false');
    body.replaceChildren();
    note('');
    if(location.hash===hash||joining()||onDayPage())history.replaceState(history.state,'',location.pathname+location.search);
  }
  function build(){
    const css=node(document.head,'style');
    css.textContent=`
      .cg-dialog{width:min(560px,95vw);max-width:none;max-height:90vh;max-height:90dvh;
        padding:clamp(14px,4vw,24px);margin:auto;color:#16362f;background:#fff;border:1px solid #cdded7;
        font-size:16px;line-height:1.48;border-radius:18px;overflow:auto;overscroll-behavior:contain;
        text-align:left;letter-spacing:-.015em;overflow-wrap:anywhere;word-break:keep-all}
      .cg-dialog,.cg-dialog *{box-sizing:border-box;min-width:0}
      .cg-dialog::backdrop{background:#102a2566}
      .cg-dialog h2,.cg-dialog h3,.cg-dialog p{margin:0}
      .cg-dialog h2{font-size:21px;line-height:1.25;font-weight:800}
      .cg-dialog h3{font-size:18px;line-height:1.35;font-weight:750}
      .cg-dialog p{color:#47665d;font-size:15px}
      .cg-dialog [hidden]{display:none!important}
      .cg-dialog .cg-stack{display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}
      .cg-dialog>div.cg-stack{margin-top:10px}
      .cg-dialog .cg-line{display:flex;align-items:center;justify-content:space-between;gap:8px}
      .cg-dialog .cg-line button{flex:none}
      .cg-dialog .cg-share{display:flex;flex-wrap:wrap;gap:8px}
      .cg-dialog .cg-share>*{flex:1 1 auto}
      .cg-dialog .cg-request{display:grid;gap:8px;padding-top:10px;border-top:1px solid #cdded7}
      .cg-dialog .cg-accept{background:#195c4d;color:white;border-color:#195c4d}
      .cg-dialog summary{padding:12px 0;cursor:pointer;font-weight:700}
      .cg-dialog .cg-card{background:#f1f8f5;border:1px solid #d9ebe1;border-radius:12px;padding:14px}
      .cg-dialog .cg-account{padding:8px 0 10px;border-bottom:1px solid #dfebe6}
      .cg-dialog .cg-account p,.cg-dialog .cg-detail{font-size:14px}
      .cg-dialog button,.cg-dialog a,.cg-dialog input,.cg-dialog select{font:inherit;border:1px solid #bbd7cb;
        font-size:16px;line-height:1.3;min-height:46px;background:white;color:#164e40;border-radius:10px;padding:10px 12px}
      .cg-dialog button,.cg-dialog a{font-weight:700;text-decoration:none;cursor:pointer;display:inline-flex;
        justify-content:center;align-items:center;touch-action:manipulation;text-align:center}
      .cg-dialog button:disabled,.cg-dialog input:disabled,.cg-dialog select:disabled{opacity:.55;cursor:default}
      .cg-dialog .cg-primary{background:#195c4d;color:white;border-color:#195c4d;width:100%}
      .cg-dialog .cg-light{color:#346559;border-color:transparent;background:transparent;font-size:15px;padding:8px}
      .cg-dialog .cg-danger{color:#a32f25;border-color:#efccc5;font-size:15px}
      .cg-dialog input,.cg-dialog select{width:100%;margin-top:5px;font-weight:500;color:#15342d}
      .cg-dialog label{display:block;font-weight:700;font-size:15px}
      .cg-dialog [role=status]{margin-top:12px;border-radius:10px;padding:10px 12px;background:#edf8f2;color:#17583f}
      .cg-dialog [role=status].cg-error{background:#fff2e7;color:#923617}
      .cg-dialog :focus-visible{outline:3px solid #3a8982;outline-offset:2px}
      @media(max-width:360px){.cg-dialog .cg-card{padding:11px}.cg-dialog .cg-line{gap:4px}}
    `;
    dialog=node(document.body,'dialog',null,'cg-dialog');
    dialog.setAttribute('aria-labelledby','clubGamesTitle');
    const header=node(dialog,'div',null,'cg-line');
    title=node(header,'h2','임원 · 게임 생성');title.id='clubGamesTitle';
    button(header,'닫기',()=>dialog.close(),'cg-light');
    status=node(dialog,'p');
    status.setAttribute('role','status');
    body=node(dialog,'div',null,'cg-stack');
    dialog.onclose=()=>{if(!dialog.open)close();};
  }
  function describe(error){
    switch(error?.code){
      case 'auth/popup-blocked':return '로그인 창이 차단됐습니다. Safari나 Chrome에서 열어 주세요.';
      case 'auth/popup-closed-by-user':return '로그인을 취소했습니다.';
      case 'functions/unauthenticated':return '로그아웃한 뒤 승인된 Google 계정으로 다시 연결해 주세요.';
      case 'functions/permission-denied':return '이 계정의 임원 권한을 확인해 주세요.';
      case 'functions/aborted':return '다른 기기의 변경이 있습니다. 목록을 다시 확인해 주세요.';
    }
    return /^(functions\/(invalid-argument|failed-precondition|already-exists|resource-exhausted|not-found))$/.test(error?.code)
      ?error.message:'연결을 확인하고 다시 시도해 주세요.';
  }
  function active(id){return dialog.open&&id===epoch;}
  function localUser(id){return active(id)&&account&&auth.currentUser?.uid===account.uid;}
  function start(){
    stopRefresh();
    title.textContent=onDayPage()?'하루 맡기기':joining()?'임원 초대':'임원 · 게임 생성';
    const id=++epoch;
    body.setAttribute('aria-busy','false');
    body.setAttribute('data-review','false');
    body.replaceChildren();
    note('');
    return id;
  }
  function login(){
    const id=start();
    node(body,'p',onDayPage()?'공유 명부를 저장한 관리자 계정으로 로그인하세요.':joining()?'본인 Google 계정을 선택하고 모임에서 쓰는 이름을 확인하세요. 관리자가 승인하면 게임을 운영할 수 있습니다.':'클럽에서 승인한 Google 계정으로 로그인하세요.');
    if(joining())node(body,'p','카톡에서 로그인이 되지 않으면 메뉴에서 Safari 또는 Chrome으로 열어 주세요.','cg-detail');
    const enter=button(body,'Google로 로그인',async()=>{
      if(!active(id)||enter.disabled)return;
      enter.disabled=true;
      try{
        const provider=new authApi.GoogleAuthProvider();
        provider.setCustomParameters({prompt:'select_account'});
        await authApi.signInWithPopup(auth,provider);
      }catch(e){
        if(active(id)){note(describe(e),true);enter.disabled=false;}
      }
    },'cg-primary');
  }
  async function initialize(){
    const root='https://www.gstatic.com/firebasejs/10.12.0/';
    const appApi=await import(root+'firebase-app.js');
    authApi=await import(root+'firebase-auth.js');
    const functionsApi=await import(root+'firebase-functions.js');
    const app=appApi.getApps().find(a=>a.name==='roster-cloud')||
      appApi.initializeApp(window.KokMatchFirebaseConfig,'roster-cloud');
    auth=authApi.getAuth(app);
    const fn=functionsApi.httpsCallable(functionsApi.getFunctions(app,'us-central1'),endpoint);
    call=async data=>(await fn(data)).data;
    authApi.onAuthStateChanged(auth,user=>{
      if(account?.uid!==user?.uid)selected='';
      account=user;
      if(dialog.open)show();
    });
  }
  function open(){
    if(!dialog)build();
    if(dialog.open&&body.getAttribute('aria-busy')==='true')return;
    if(!dialog.open)dialog.showModal();
    if(account!==undefined)return show();
    start();
    note('Google 연결을 확인하고 있습니다.');
    if(!connecting)connecting=initialize().catch(()=>{
      connecting=null;
      if(!dialog.open)return;
      note('로그인 화면을 불러오지 못했습니다.',true);
      button(body,'다시 시도',open);
    });
    return connecting;
  }
  const endpoint='dailyClubGame';
  const validGame=id=>typeof id==='string'&&/^C[0-9a-f]{32}$/.test(id);
  const kstDay=()=>new Date(Date.now()+9*60*60*1000).toISOString().slice(0,10);
  function accountBar(id){
    const bar=node(body,'div',null,'cg-line cg-account');
    node(bar,'p',[account.displayName,account.email].filter(Boolean).join(' · '));
    const logout=button(bar,'로그아웃',async()=>{
      if(!localUser(id)||logout.disabled)return;
      logout.disabled=true;
      try{await authApi.signOut(auth);}
      catch{if(active(id)){logout.disabled=false;note('로그아웃하지 못했습니다. 다시 시도해 주세요.',true);}}
    },'cg-light');
  }
  const joinPrefix='#club-join=';
  function inviteParts(){
    const parsed=/^#club-join=([a-f0-9]{40})\.([a-f0-9]{32})$/.exec(location.hash);
    return parsed?{clubId:parsed[1],inviteId:parsed[2]}:null;
  }
  const joining=()=>location.hash.startsWith(joinPrefix);
  // Refresh only the open invitation or review panel. A return from the
  // share sheet must not break the first check, or overwrite a manual edit.
  let refreshTimer,resumeRefresh;
  function stopRefresh(){
    if(refreshTimer)clearTimeout(refreshTimer);
    refreshTimer=null;resumeRefresh=null;
  }
  function waiting(id,fn,until){
    stopRefresh();
    if(!localUser(id)||typeof setTimeout!=='function'||Date.now()>=until)return;
    resumeRefresh=()=>{
      if(!localUser(id)||document.hidden||navigator.onLine===false)return;
      stopRefresh();
      return fn();
    };
    refreshTimer=setTimeout(resumeRefresh,12000);
  }
  document.addEventListener('visibilitychange',()=>resumeRefresh?.());
  window.addEventListener('online',()=>resumeRefresh?.());
  function gotoClubs(id,clubId){
    if(!active(id))return;
    history.replaceState(history.state,'',location.pathname+location.search+hash);
    selected=clubId||'';
    return show();
  }
  function joinTrouble(id,text){
    if(!active(id))return;
    node(body,'p',text);
    button(body,'임원 시작 화면',()=>gotoClubs(id),'cg-light');
  }
  function askToJoin(id,target,info){
    if(!localUser(id))return;
    const section=node(body,'section',null,'cg-card cg-stack');
    node(section,'h3',info.name+' · 임원 신청');
    node(section,'p','이름과 로그인한 Google 이메일을 이 모임의 관리자에게 보냅니다. 승인 후 게임을 만들고 운영할 수 있습니다.','cg-detail');
    const name=node(node(section,'label','임원 표시 이름'),'input');
    name.type='text';name.autocomplete='name';name.required=true;name.maxLength=20;
    name.placeholder='모임에서 쓰는 이름';
    name.value=String(account.displayName||'').trim();
    const submitJoin=button(section,'임원 신청',async()=>{
      const here=inviteParts();
      if(!localUser(id)||submitJoin.disabled||here?.inviteId!==target.inviteId||here?.clubId!==target.clubId)return;
      const display=name.value.trim();
      if(!display||display.length>20||/[<>\x00-\x1f]/.test(display))return note('모임에서 쓰는 이름을 20자 안으로 입력하세요.',true);
      submitJoin.disabled=true;name.disabled=true;
      note('신청을 보내고 있습니다.');
      try{
        const result=await call({action:'join',...target,name:display});
        if(!localUser(id))return;
        if(!result?.ok||!['pending','approved'].includes(result.state))throw Error();
        if(result.state==='approved')return gotoClubs(id,target.clubId);
        return await approvalPending(id,target,info.name);
      }catch(e){
        if(!localUser(id))return;
        note(describe(e)+' 신청 상태를 먼저 확인하세요.',true);
        button(section,'신청 상태 확인',()=>{if(localUser(id))return show();});
      }
    },'cg-primary');
    node(section,'p','다른 계정이면 위에서 로그아웃하고 다시 로그인하세요.','cg-detail');
    note('');
  }
  function approvalPending(id,target,clubName){
    if(!localUser(id))return;
    const watchId=start();
    accountBar(watchId);
    const panel=node(body,'section',null,'cg-card cg-stack');
    node(panel,'h3',clubName+' · 승인 대기 중');
    node(panel,'p','신청을 보냈습니다. 3분 동안 승인을 자동으로 확인합니다. 나중에 같은 링크를 다시 열어도 됩니다.');
    const until=Date.now()+180000;
    const check=async manual=>{
      if(!localUser(watchId)||retryButton.disabled)return;
      stopRefresh();retryButton.disabled=true;
      try{
        const info=await call({action:'joinInfo',...target});
        if(!localUser(watchId))return;
        if(info.state==='approved')return gotoClubs(watchId,target.clubId);
        if(info.state!=='pending'){
          const fresh=start();accountBar(fresh);
          askToJoin(fresh,target,info);
          note('진행 중인 신청이 없습니다. 다시 신청하기 전에 관리자에게 확인하세요.',true);
          return;
        }
        if(manual)note('아직 승인 대기 중입니다.');
      }catch(e){
        if(localUser(watchId)&&e?.code==='functions/not-found')return show();
        if(localUser(watchId))note(describe(e),true);
      }finally{
        if(localUser(watchId)){
          retryButton.disabled=false;
          stopRefresh();waiting(watchId,()=>check(false),until);
        }
      }
    };
    const retryButton=button(panel,'승인 상태 확인',()=>check(true),'cg-primary');
    waiting(watchId,()=>check(false),until);
  }
  async function showInvite(id){
    const target=inviteParts();
    if(!target){note('');return joinTrouble(id,'초대 링크가 올바르지 않습니다. 관리자에게 새 링크를 요청하세요.');}
    note('초대를 확인하고 있습니다.');
    try{
      const info=await call({action:'joinInfo',...target});
      if(!localUser(id))return;
      if(info?.state==='approved')return gotoClubs(id,target.clubId);
      if(info?.state==='pending')return approvalPending(id,target,info.name);
      if(info?.state==='ready'&&info.name)return askToJoin(id,target,info);
      throw Error();
    }catch(e){
      if(!localUser(id))return;
      note('');
      if(['functions/not-found','functions/permission-denied','functions/failed-precondition','functions/invalid-argument'].includes(e?.code)){
        return joinTrouble(id,'초대가 끝났거나 유효하지 않습니다. 관리자에게 새 링크를 요청하세요.');
      }
      retry(id,describe(e));
    }
  }
  function retry(id,message){
    if(!localUser(id))return;
    note(message,true);
    button(body,'목록 다시 확인',()=>{if(localUser(id))return show();});
  }
  async function show(message=''){
    if(!account)return login();
    const id=start();
    accountBar(id);
    if(joining())return showInvite(id);
    note('클럽을 확인하고 있습니다.');
    try{
      const result=await call({action:'list'});
      if(!localUser(id))return;
      if(!Array.isArray(result?.clubs))throw Error();
      if(onDayPage())return dayPanel(result.clubs);
      if(!result.clubs.length){
        note('');
        node(body,'h3','연결된 클럽이 없습니다.');
        node(body,'p','임원은 클럽에서 승인한 Google 계정으로 로그인하세요. 관리자는 사용이 승인된 클럽의 서버 명부를 확인하세요.');
        button(body,'목록 다시 확인',()=>{if(localUser(id))return show();});
        return;
      }
      choose(result.clubs,message);
    }catch(error){retry(id,describe(error));}
  }
  function choose(clubs,message,draft){
    const id=start();
    accountBar(id);
    const club=clubs.find(c=>c.clubId===selected)||clubs[0];
    selected=club.clubId;
    if(clubs.length>1){
      const select=node(node(body,'label','클럽 선택'),'select');
      for(const c of clubs){
        const option=node(select,'option',c.name+' · '+(c.owner?'관리자':'임원'));
        option.value=c.clubId;
      }
      select.value=selected;
      select.onchange=()=>{
        if(!localUser(id))return;
        selected=select.value;
        choose(clubs);
      };
    }
    if(club.owner)pendingList(id,clubs,club);
    const panel=node(body,'section',null,'cg-card cg-stack');
    node(panel,'h3',club.name+' · '+(club.owner?'관리자':'임원'));
    if(club.owner)node(panel,'p','서버 명부 '+club.count+'명 · 버전 '+club.revision,'cg-detail');
    const previous=validGame(club.gameId);
    const today=previous&&club.gameDate===kstDay();
    if(previous){
      const url=new URL('checkin.html?id='+club.gameId,location.href).href;
      node(panel,'p',(today?'오늘 게임':'기존 게임')+' · '+club.gameDate);
      const link=node(panel,'a',today?'오늘 게임 열기':'기존 게임 열기','cg-primary');
      link.href=url;
      shareTools(panel,id,url,'게임',club.name+' · '+club.gameDate);
    }
    if(!today){
      const select=node(node(panel,'label','사용할 코트 수'),'select');
      for(let n=1;n<=12;n++)node(select,'option',n+'코트').value=String(n);
      select.value='4';
      button(panel,'오늘 게임 생성',()=>{
        if(!localUser(id))return;
        const courts=Number(select.value);
        if(!Number.isInteger(courts)||courts<1||courts>12)return note('코트 수를 확인해 주세요.',true);
        if(!confirm(club.name+' · '+courts+'코트로 오늘 게임을 만들까요?'))return;
        return submit(id,clubs,club,{action:'create',courts});
      },'cg-primary');
      node(panel,'p','최신 서버 명부를 사용합니다. 이미 열린 오늘 게임이나 진행 중인 게임이 있으면 이어서 엽니다.','cg-detail');
    }
    if(club.owner)manage(id,clubs,club,draft);
    else node(body,'p','직접 출전하지 않아도 게임을 운영할 수 있습니다.','cg-detail');
    button(body,'목록 새로고침',()=>{if(localUser(id))return show();},'cg-light');
    note(message||'');
  }
  function shareTools(parent,id,url,label,title){
    const group=node(parent,'div',null,'cg-share');
    async function copy(){
      if(!localUser(id))return;
      try{
        await navigator.clipboard.writeText(url);
        if(localUser(id))note(label+' 링크를 복사했습니다.');
      }catch{
        if(!localUser(id))return;
        window.prompt('아래 링크를 복사해 주세요.',url);
      }
    }
    button(group,label+' 링크 복사',copy);
    if(navigator.share)button(group,label+' 링크 공유',async()=>{
      if(!localUser(id))return;
      try{await navigator.share({title,url});}
      catch(e){if(e.name!=='AbortError'&&localUser(id))note('공유 창을 열지 못했습니다. 링크 복사를 이용하세요.',true);}
    });
  }
  function review(id,clubs,club,person,change){
    if(!localUser(id)||!club.owner||selected!==club.clubId)return;
    const reviewId=start();
    body.setAttribute('data-review','true');
    const granting=change.action==='grant';
    const panel=node(body,'section',null,'cg-card cg-stack');
    node(panel,'h3',granting?'임원 승인 확인':'임원 권한 회수 확인');
    node(panel,'strong',club.name);
    node(panel,'p',person.name);
    node(panel,'p',person.email);
    node(panel,'p',granting?'이 계정에 게임 생성과 운영을 허용할까요?':'이 계정의 게임 생성과 운영 권한을 회수할까요?');
    const actions=node(panel,'div',null,'cg-share');
    const cancel=button(actions,'취소',()=>{
      if(localUser(reviewId))choose(clubs,'',granting?person:null);
    });
    button(actions,granting?'승인 확정':'회수 확정',()=>{
      if(localUser(reviewId))return submit(reviewId,clubs,club,change);
    },granting?'cg-primary':'cg-danger');
    dialog.scrollTop=0;
    cancel.focus?.();
  }
  function reviewRequest(id,clubs,club,person,action){
    if(!localUser(id)||!club.owner||selected!==club.clubId)return;
    const reviewId=start();
    body.setAttribute('data-review','true');
    const end=action==='closeInvite',approve=action==='approve';
    const panel=node(body,'section',null,'cg-card cg-stack');
    node(panel,'h3',end?'초대 링크 종료':approve?'임원 승인 확인':'임원 신청 거절');
    node(panel,'strong',club.name);
    if(end)node(panel,'p','이 링크로 새로 신청할 수 없게 됩니다. 접수된 신청과 기존 임원의 권한은 유지됩니다.');
    else{
      node(panel,'p',person.name);
      node(panel,'p',person.email);
      node(panel,'p',approve?'아는 임원의 계정인지 확인하세요. 승인하면 이 클럽의 명부로 게임을 만들고 운영할 수 있습니다.':'이 신청을 거절할까요?');
    }
    const group=node(panel,'div',null,'cg-share');
    const back=button(group,'취소',()=>{if(localUser(reviewId))choose(clubs);});
    const payload=end?{action,inviteId:club.invite.inviteId}:{action,requestId:person.requestId};
    button(group,end?'종료 확정':approve?'승인 확정':'거절 확정',()=>{
      if(localUser(reviewId))return submit(reviewId,clubs,club,payload);
    },approve?'cg-primary':'cg-danger');
    dialog.scrollTop=0;
    back.focus?.();
  }
  function pendingList(id,clubs,club){
    const requests=club.pending||[];
    if(!requests.length)return;
    const section=node(body,'section',null,'cg-card cg-stack');
    node(section,'h3','승인 대기 '+requests.length+'명');
    node(section,'p','이름은 신청자가 입력했습니다. 아는 임원의 Google 이메일인지 확인하세요.','cg-detail');
    for(const item of requests){
      const row=node(section,'div',null,'cg-request');
      const detail=node(row,'div');
      node(detail,'strong',item.name);
      node(detail,'p',item.email,'cg-detail');
      const buttons=node(row,'div',null,'cg-share');
      button(buttons,'거절',()=>reviewRequest(id,clubs,club,item,'reject'),'cg-danger');
      button(buttons,'승인',()=>reviewRequest(id,clubs,club,item,'approve'),'cg-accept');
    }
  }
  function inviteControls(panel,id,clubs,club){
    const token=club.invite;
    const box=node(panel,'section',null,'cg-card cg-stack');
    node(box,'h3','임원 초대');
    if(!token||!(/^[a-f0-9]{32}$/.test(token.inviteId))||token.expiresAt<=Date.now()){
      node(box,'p','임원들에게 링크 하나를 보내세요. 각자 Google로 로그인해 신청하면 여기서 승인할 수 있습니다.','cg-detail');
      button(box,'임원 초대 링크 만들기',()=>{
        if(localUser(id))return submit(id,clubs,club,{action:'invite'});
      });
      node(box,'p','7일간 신청 가능 · 관리자 승인 전에는 운영할 수 없습니다.','cg-detail');
    }else{
      const url=new URL('index.html'+joinPrefix+club.clubId+'.'+token.inviteId,location.href).href;
      const kst=new Date(token.expiresAt+9*3600000).toISOString().slice(5,16).replace('T',' ');
      node(box,'p','임원에게 카톡으로 보내세요. 로그인 후 이름만 확인하면 됩니다. 신청은 이 화면 상단에 표시됩니다.','cg-detail');
      shareTools(box,id,url,'초대','민턴LIVE · 임원 신청');
      const line=node(box,'div',null,'cg-line');
      node(line,'p',kst+'까지 · 한국 시간','cg-detail');
      button(line,'초대 종료',()=>reviewRequest(id,clubs,club,null,'closeInvite'),'cg-light');
      button(box,'신청 확인',()=>{if(localUser(id))return show();});
    }
  }
  function manage(id,clubs,club,draft){
    const panel=node(body,'section',null,'cg-stack');
    const officers=club.officers||[];
    inviteControls(panel,id,clubs,club);
    node(panel,'h3','승인 임원 '+officers.length+'명');
    node(panel,'p','승인한 임원은 이 클럽의 활동 회원을 불러와 게임을 만들고 운영할 수 있습니다. 원본 명부는 수정할 수 없습니다.','cg-detail');
    for(const o of officers){
      const row=node(panel,'div',null,'cg-line');
      const who=node(row,'div');
      node(who,'strong',o.name);
      node(who,'p',o.email,'cg-detail');
      const revoke=button(row,'권한 회수',()=>{
        if(!localUser(id))return;
        review(id,clubs,club,o,{action:'revoke',officerId:o.officerId});
      },'cg-danger');
      revoke.setAttribute('aria-label',o.name+' 권한 회수');
    }
    const manual=node(panel,'details');
    node(manual,'summary','이름과 이메일로 직접 등록');
    if(draft)manual.open=true;
    const form=node(manual,'form',null,'cg-stack');
    const name=node(node(form,'label','임원 표시 이름'),'input');
    name.type='text';name.required=true;name.maxLength=20;name.autocomplete='off';
    const email=node(node(form,'label','임원 Google 이메일'),'input');
    email.type='email';email.required=true;email.autocomplete='off';email.autocapitalize='none';email.spellcheck=false;
    if(draft){name.value=draft.name;email.value=draft.email;}
    node(form,'button','임원 승인').type='submit';
    form.onsubmit=event=>{
      event.preventDefault();
      if(!localUser(id))return;
      const person=name.value.trim(),address=email.value.trim().toLowerCase();
      if(!person||!address||!form.reportValidity())return note('이름과 Google 이메일을 확인해 주세요.',true);
      const officer={email:address,name:person};
      review(id,clubs,club,officer,{action:'grant',...officer});
    };
    if(club.invite?.expiresAt>Date.now()){
      const until=Date.now()+180000;
      const panelForGame=()=>body.querySelector?.('.cg-card select');
      const checkInbox=async()=>{
        if(!localUser(id)||manual.open)return;
        const courts=panelForGame()?.value;
        try{
          const result=await call({action:'list'});
          if(!localUser(id)||manual.open)return;
          const fresh=result.clubs?.find(x=>x.clubId===club.clubId&&x.owner);
          if(!fresh||JSON.stringify(fresh.pending||[])!==JSON.stringify(club.pending||[])||
            fresh.invite?.inviteId!==club.invite?.inviteId){
            if(fresh){
              const selectedCourts=panelForGame()?.value||courts;
              choose(result.clubs,'신청 목록을 갱신했습니다.');
              const selector=panelForGame();
              if(selector&&selectedCourts)selector.value=selectedCourts;
              dialog.scrollTop=0;
            }
            else return show();
            return;
          }
        }catch{}
        if(localUser(id))waiting(id,checkInbox,until);
      };
      waiting(id,checkInbox,until);
    }
    if(officers.length){
      node(panel,'p','이미 승인된 임원이 사용하는 시작 링크입니다.','cg-detail');
      shareTools(panel,id,new URL('index.html'+hash,location.href).href,'임원','민턴LIVE · 임원 게임 생성');
    }
  }
  async function submit(id,clubs,club,change){
    if(!localUser(id)||selected!==club.clubId)return;
    const requestId=start();
    body.setAttribute('aria-busy','true');
    note('처리 결과를 확인하고 있습니다.');
    try{
      if(change.action==='create'&&club.owner&&window.prepareSharedScores){
        await window.prepareSharedScores(account.uid,club.clubId);
        if(!localUser(requestId)||selected!==club.clubId)return;
      }
      const result=await call({...change,clubId:club.clubId});
      if(!localUser(requestId))return;
      if(change.action==='create'){
        if(!validGame(result?.gameId)||!result.gameDate)throw Error();
        club.gameId=result.gameId;
        club.gameDate=result.gameDate;
        choose(clubs,result.created?'오늘 게임을 만들었습니다.':'기존 게임을 확인했습니다.');
        dialog.scrollTop=0;
        return;
      }
      if(change.action==='invite'){
        if(!/^[a-f0-9]{32}$/.test(result?.inviteId)||!(result.expiresAt>Date.now()))throw Error();
        club.invite=result;
        choose(clubs,'초대 링크를 만들었습니다. 임원에게 공유하세요.');
        return;
      }
      if(result?.ok!==true)throw Error();
      const messages={approve:'임원을 승인했습니다.',grant:'임원을 승인했습니다.',reject:'신청을 거절했습니다.',closeInvite:'초대 링크를 종료했습니다.',revoke:'임원 권한을 회수했습니다.'};
      await show(messages[change.action]);
      if(dialog.open)dialog.scrollTop=0;
    }catch(e){
      if(!localUser(requestId))return;
      body.setAttribute('aria-busy','false');
      accountBar(requestId);
      retry(requestId,describe(e)+' 처리 결과는 목록에서 확인하세요.');
    }
  }
  // Daily delegation is a separate owner action. Never turn a pass into a standing role.
  const dayHash='#club-day';
  const onDayPage=()=>location.hash===dayHash;
  function installDayButton(){
    const anchor=document.querySelector?.('a.main-balance-entry');
    if(!anchor?.parentNode||document.getElementById('clubDayEntry'))return;
    const bar=document.createElement('div');
    bar.className='cg-home';
    anchor.before(bar);
    bar.append(anchor);
    const link=node(bar,'a','하루 맡기기');
    link.id='clubDayEntry';
    link.href=dayHash;
    link.setAttribute('aria-haspopup','dialog');
    node(document.head,'style',`
      .cg-home{display:flex;align-items:center;gap:8px;width:calc(100% - 32px);max-width:1100px;margin:auto;
        border-bottom:1px solid var(--ui-line,#d5e5de)}
      .km-admin-page .cg-home a.main-balance-entry{flex:1;min-width:0;width:auto;border-bottom:0;word-break:keep-all}
      #clubDayEntry{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;min-height:44px;
        margin:4px 0;padding:8px 12px;background:#edf7f1;border:1px solid #bad7c8;border-radius:10px;
        color:#175941;text-decoration:none;font:700 14px/1.35 system-ui;white-space:nowrap}
      .cg-dialog .cg-handoff{color:#3b321a;background:#fee96b;border-color:#eed44c}
      .cg-dialog input[type=date]{box-sizing:border-box;max-width:100%;min-width:0;appearance:none}
      @media(max-width:360px){.km-admin-page .cg-home a.main-balance-entry{gap:4px;padding-inline:0;font-size:13px}
        .km-admin-page .cg-home a.main-balance-entry::after{display:none}#clubDayEntry{padding-inline:9px}}
    `);
  }
  function dayShare(parent,id,club,pass){
    if(pass.claimed||!/^[a-f0-9]{32}$/.test(pass.passId)||!/^[a-f0-9]{64}$/.test(pass.token))return;
    const url=new URL('day.html#'+[club.clubId,pass.passId,pass.token].join('.'),location.href).href;
    const line=node(parent,'div',null,'cg-share');
    const live=()=>onDayPage()&&localUser(id)&&selected===club.clubId;
    if(navigator.share)button(line,'개인톡으로 공유',async()=>{
      if(!live())return;
      try{await navigator.share({title:'민턴LIVE 하루 맡기기',text:pass.date+' 하루만 운동 진행을 부탁드려요. 당일에 사용할 기기에서 열어 주세요. 다른 사람에게 전달하지 마세요.',url});}
      catch(e){if(live()&&e.name!=='AbortError')note('공유가 지원되지 않습니다. 링크를 복사해 개인톡으로 보내세요.',true);}
    },'cg-handoff');
    button(line,'링크 복사',async()=>{
      if(!live())return;
      try{await navigator.clipboard.writeText(url);if(live())note('복사했습니다. '+pass.name+' 님에게만 보내세요.');}
      catch{if(live())window.prompt('위임 링크를 복사해 개인톡으로 보내세요.',url);}
    },navigator.share?'':'cg-primary');
  }
  async function dayPanel(clubs,message='',fresh){
    const id=start();
    const live=()=>localUser(id)&&onDayPage();
    const mine=clubs.filter(c=>c.owner);
    if(!mine.length){
      accountBar(id);
      node(body,'p','하루 맡기기는 사용이 허용된 클럽의 명부 관리자만 할 수 있습니다.');
      return;
    }
    const club=mine.find(c=>c.clubId===selected)||mine[0];
    selected=club.clubId;
    const clubId=club.clubId;
    note('명부를 불러오고 있습니다.');
    let data;
    try{
      data=await call({action:'dayList',clubId});
      if(!live())return;
      if(!Array.isArray(data?.members)||!Array.isArray(data?.passes)||!data.today)throw Error();
    }catch(e){if(live())retry(id,describe(e));return;}
    note(message);
    dialog.scrollTop=0;
    if(mine.length>1){
      const select=node(node(body,'label','클럽'),'select');
      for(const c of mine)node(select,'option',c.name).value=c.clubId;
      select.value=clubId;
      select.onchange=()=>{if(live()){selected=select.value;return dayPanel(clubs);}};
    }else node(body,'h3',club.name);
    async function save(change){
      if(!live()||selected!==clubId)return;
      const key=start();
      body.setAttribute('aria-busy','true');
      const issuing=change.action==='dayIssue';
      note(issuing?'링크를 만들고 있습니다.':'위임을 회수하고 있습니다.');
      try{
        if(issuing&&window.prepareSharedScores){
          note('공유 명부 점수를 확인하고 있습니다.');
          await window.prepareSharedScores(account.uid,clubId);
          if(!localUser(key)||!onDayPage()||selected!==clubId)return;
        }
        const result=await call({...change,clubId});
        if(!localUser(key)||!onDayPage())return;
        if(issuing){
          if(!result?.passId||!result.token)throw Error();
          return dayPanel(clubs,'',result);
        }
        if(!result?.ok)throw Error();
        return dayPanel(clubs,'위임을 회수했습니다.');
      }catch(e){
        if(!localUser(key)||!onDayPage())return;
        body.setAttribute('aria-busy','false');
        retry(key,(e.code?describe(e):'공유 명부 저장 상태를 확인하세요.')+' 위임 목록을 다시 확인하세요.');
      }
    }
    function row(p){
      const box=node(body,'section',null,'cg-card cg-stack');
      node(box,'h3',p.name+' · '+p.date);
      if(p.claimed)node(box,'p','기기에 연결됨 · 당일 자정에 자동 종료');
      else if(p.token){
        node(box,'p','처음 수락한 브라우저에 연결됩니다. 본인에게만 보내세요.','cg-detail');
        dayShare(box,id,club,p);
      }else node(box,'p','이 링크를 사용할 수 없습니다. 회수 후 다시 지정하세요.');
      button(box,'위임 회수',()=>{
        if(live()&&confirm(p.date+' '+p.name+' 님의 위임을 회수할까요? 기존 게임은 유지됩니다.'))return save({action:'dayRevoke',passId:p.passId});
      },'cg-danger');
    }
    const created=fresh&&data.passes.find(p=>p.passId===fresh.passId);
    if(created){
      row(created);
      button(body,'위임 목록',()=>{if(live())return dayPanel(clubs);},'cg-light');
      return;
    }
    const pick=node(node(body,'label','맡길 사람'),'select');
    node(pick,'option','명부에서 이름 선택').value='';
    for(const person of data.members)node(pick,'option',person.name+(person.official?' · 임원':'')).value=person.key;
    pick.value='';
    const date=node(node(body,'label','운동일'),'input');
    date.type='date';date.min=data.today;date.value=data.today;
    const hint=node(body,'p','','cg-detail');
    const issue=button(body,'위임 링크 만들기',()=>{
      if(!live()||issue.disabled||!date.reportValidity()||!data.members.some(m=>m.key===pick.value))return;
      return save({action:'dayIssue',memberKey:pick.value,date:date.value,issueId:crypto.randomUUID().replaceAll('-','')});
    },'cg-primary');
    const validate=()=>{
      const taken=data.passes.find(p=>p.date===date.value);
      issue.disabled=!!taken||!pick.value||!date.value||date.value<data.today;
      hint.textContent=taken?'이미 '+taken.name+' 님에게 맡긴 날입니다. 아래에서 확인하세요.':
        '선택한 날에만 이 명부로 게임을 만들고 진행할 수 있습니다. 한국 시간 기준입니다.';
    };
    pick.onchange=date.onchange=date.oninput=validate;
    validate();
    if(data.passes.length){
      node(body,'h3','맡긴 내역');
      for(const p of data.passes)row(p);
      button(body,'목록 새로고침',()=>{if(live())return dayPanel(clubs);},'cg-light');
    }
  }
  installDayButton();
  window.openClubGames=open;
  function fromLink(){if(location.hash===hash||joining()||onDayPage())open();}
  function cancelReview(){
    if(dialog?.open&&(onDayPage()||body.getAttribute('data-review')==='true'))dialog.close();
  }
  window.addEventListener('pagehide',cancelReview);
  window.addEventListener('hashchange',()=>{
    if(location.hash===hash||joining()||onDayPage())fromLink();
    else if(dialog?.open)dialog.close();
  });
  fromLink();
})();
