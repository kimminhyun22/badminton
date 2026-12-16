(function(){
  'use strict';
  const hash='#club-games';
  let dialog,body,status,auth,authApi,call,connecting,account,epoch=0,selected='';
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
    epoch++;
    selected='';
    body.setAttribute('aria-busy','false');
    body.setAttribute('data-review','false');
    body.replaceChildren();
    note('');
    if(location.hash===hash)history.replaceState(history.state,'',location.pathname+location.search);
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
    node(header,'h2','임원 · 게임 생성').id='clubGamesTitle';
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
    const id=++epoch;
    body.setAttribute('aria-busy','false');
    body.setAttribute('data-review','false');
    body.replaceChildren();
    note('');
    return id;
  }
  function login(){
    const id=start();
    node(body,'p','클럽에서 승인한 Google 계정으로 로그인하세요.');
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
  function retry(id,message){
    if(!localUser(id))return;
    note(message,true);
    button(body,'목록 다시 확인',()=>{if(localUser(id))return show();});
  }
  async function show(message=''){
    if(!account)return login();
    const id=start();
    accountBar(id);
    note('클럽을 확인하고 있습니다.');
    try{
      const result=await call({action:'list'});
      if(!localUser(id))return;
      if(!Array.isArray(result?.clubs))throw Error();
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
  function manage(id,clubs,club,draft){
    const panel=node(body,'section',null,'cg-stack');
    const officers=club.officers||[];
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
    const form=node(panel,'form',null,'cg-stack');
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
    if(officers.length){
      node(panel,'p','승인한 임원에게 이 링크를 보내세요. 본인 계정으로 로그인하면 됩니다.','cg-detail');
      shareTools(panel,id,new URL('index.html'+hash,location.href).href,'임원','민턴LIVE · 임원 게임 생성');
    }
  }
  async function submit(id,clubs,club,change){
    if(!localUser(id)||selected!==club.clubId)return;
    const requestId=start();
    body.setAttribute('aria-busy','true');
    note('처리 결과를 확인하고 있습니다.');
    try{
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
      if(result?.ok!==true)throw Error();
      await show(change.action==='grant'?'임원을 승인했습니다.':'임원 권한을 회수했습니다.');
    }catch(e){
      if(!localUser(requestId))return;
      body.setAttribute('aria-busy','false');
      accountBar(requestId);
      retry(requestId,describe(e)+' 처리 결과는 목록에서 확인하세요.');
    }
  }
  window.openClubGames=open;
  function fromLink(){if(location.hash===hash)open();}
  function cancelReview(){
    if(dialog?.open&&body.getAttribute('data-review')==='true')dialog.close();
  }
  window.addEventListener('pagehide',cancelReview);
  window.addEventListener('hashchange',()=>{if(location.hash===hash)fromLink();else cancelReview();});
  fromLink();
})();
