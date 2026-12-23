// The member projection only reads courts. Explicit name entry on a new
// club post hands an individual grant to the operator tab, never to the URL.
(function(){
  'use strict';
  const el=id=>document.getElementById(id);
  const params=new URLSearchParams(location.search),gameId=params.get('id');
  const fragment=location.hash,owner=params.get('owner')==='1';
  const band=params.get('band')==='1';
  const display=globalThis.clubBoardView;
  const message=text=>{el('message').textContent=text;};
  const key=(band?'minton_band_tab_':'minton_board_tab_')+gameId;
  const valid=t=>typeof t==='string'&&/^[a-f0-9]{64}$/.test(t);
  let token='',uid='',auth,api,read,request,lines;
  let epoch=0,timer,inFlight=false,closed=false,failures=0;
  const purge=()=>{
    token='';
    try{sessionStorage.removeItem(key);}catch{}
  };
  const invalid=()=>message('대진판 전용 링크를 다시 열어 주세요.');
  if(fragment)history.replaceState(null,'',location.pathname+location.search);
  if(!gameId||!/^[PN][a-f0-9]{32}$/.test(gameId)||params.getAll('id').length!==1||
      params.getAll('owner').length>1||owner&&fragment||band&&params.has('owner')||!display)return invalid();
  if(!owner){
    if(fragment){
      purge();
      if(!/^#board=[a-f0-9]{64}$/.test(fragment))return invalid();
      token=fragment.slice(7);
      try{sessionStorage.setItem(key,token);}catch{}
    }else{
      try{token=sessionStorage.getItem(key);}catch{}
    }
    if(!valid(token))return invalid();
    el('forget').hidden=false;
  }else el('home').hidden=false;
  let signin,viewerName='',lastBoard;
  function reset(){
    signin?.close();lastBoard=null;
    epoch++;clearTimeout(timer);inFlight=false;
    display.clear();
  }
  function stop(){
    closed=true;reset();el('retry').hidden=true;
    if(!owner){purge();el('forget').hidden=true;}
  }
  function close(){
    reset();closed=true;
    message('대진판을 닫았습니다.');
    el('retry').textContent='다시 보기';
    el('retry').hidden=false;
  }
  function usable(){
    return !closed&&!document.hidden&&navigator.onLine!==false&&
      (owner?!!uid&&uid===auth?.currentUser?.uid:valid(token));
  }
  function stale(){throw Error('board');}
  function route(version){
    const credential=token,accountId=uid;
    const check=()=>{if(version!==epoch||!usable())stale();};
    async function audio(fn,input){
      // A close or screen lock can deliver release after reset. Permit
      // only the original pad to relinquish its lease in that case.
      const release=input.action==='release';
      if(release){
        if(!credential&&(!accountId||auth?.currentUser?.uid!==accountId))stale();
      }else check();
      const response=await fn({...input,gameId,...(credential?{vaultBoard:credential}:{})});
      if(release)return response.data;
      check();
      return response.data;
    }
    return {key:gameId,
      lines:rows=>audio(lines,{rows}),
      receive:()=>{check();return gameId;},
      request:input=>audio(request,input),
      refresh:refresh
    };
  }
  function loginByName(){
    if(!band||!usable()||signin?.open)return;
    const version=epoch;
    const dialog=signin=document.createElement('dialog');
    dialog.id='bandOfficerLogin';
    dialog.setAttribute('aria-labelledby','bandOfficerTitle');
    document.body.append(dialog);
    const add=(parent,tag,label)=>{
      const node=document.createElement(tag);
      if(label)node.textContent=label;
      parent.append(node);
      return node;
    };
    const style=add(dialog,'style');
    style.textContent=`
      #bandOfficerLogin{color-scheme:light;box-sizing:border-box;width:min(360px,92vw);border:1px solid #ff994f;
        border-radius:20px;background:white;color:#1e1e23;padding:22px;margin:auto;font:16px/1.4 system-ui}
      #bandOfficerLogin::backdrop{background:#0009}
      #bandOfficerLogin form{display:grid;gap:14px}
      #bandOfficerLogin strong{font-size:21px}
      #bandOfficerLogin input,#bandOfficerLogin button{box-sizing:border-box;min-height:48px;width:100%;border-radius:12px;
        color:inherit;border:1px solid #d7d7da;background:white;min-width:0;font:600 17px system-ui;padding:10px}
      #bandOfficerLogin input:focus{outline:2px solid #ff8d35}
      #bandOfficerLogin button[type=submit]{background:#222226;color:white;border-color:#ff8d35}
      #bandOfficerLogin button:disabled{opacity:.55}
      #bandOfficerLogin div{display:grid;grid-template-columns:1fr 1.5fr;gap:10px}
      #bandOfficerLogin small{color:#a93115;word-break:keep-all}
      #bandOfficerLogin small:empty{display:none}`;
    const form=add(dialog,'form');
    add(form,'strong','이름으로 로그인').id='bandOfficerTitle';
    const field=add(form,'input');
    field.placeholder='본인 이름';field.setAttribute('aria-label','본인 이름');
    field.value=viewerName;field.required=true;field.maxLength=80;field.autocomplete='off';field.enterKeyHint='go';
    const msg=add(form,'small');msg.setAttribute('role','status');
    const line=add(form,'div');
    const cancel=add(line,'button','취소');cancel.type='button';cancel.onclick=()=>dialog.close();
    const enter=add(line,'button','확인');enter.type='submit';
    if(viewerName){
      const leave=add(form,'button','로그아웃');leave.type='button';
      leave.onclick=()=>{viewerName='';dialog.close();showBoard();};
    }
    dialog.onclose=()=>{if(signin===dialog)signin=null;dialog.remove();};
    const current=()=>version===epoch&&dialog.open&&signin===dialog&&usable();
    form.onsubmit=async event=>{
      event.preventDefault();
      const name=field.value.trim().normalize();
      if(!name||enter.disabled||!current())return;
      enter.disabled=field.disabled=true;msg.textContent='';enter.textContent='확인 중…';
      try{
        const {data}=await read({action:'bandLogin',gameId,token,name,entry:'name'});
        if(!current())return;
        if(data?.operator===false&&!data.token&&!data.memberId){
          try{sessionStorage.removeItem('minton_operator_tab_'+gameId);}catch{}
          viewerName=name;
          dialog.close();showBoard();return;
        }
        if(!valid(data?.token)||data.token===token||!/^ro_[0-9a-f]{32}$/.test(data.memberId))stale();
        try{
          const key='minton_operator_tab_'+gameId;
          const entry=JSON.stringify({token:data.token,memberId:data.memberId,fromBand:true});
          sessionStorage.setItem(key,entry);
          if(sessionStorage.getItem(key)!==entry)throw Error('storage');
        }catch{msg.textContent='Safari 또는 Chrome에서 링크를 열어 주세요.';return;}
        viewerName='';dialog.close();operate();
      }catch(err){
        if(!current())return;
        msg.textContent=err.code==='functions/resource-exhausted'?'잠시 후 다시 입력하세요.':
          err.code==='functions/permission-denied'?'이름과 링크를 확인하세요.':'연결을 확인하고 다시 시도하세요.';
      }finally{
        if(current()){enter.disabled=field.disabled=false;enter.textContent='확인';field.focus();field.select();}
      }
    };
    dialog.showModal();field.focus();field.select();
  }
  function operate(){
    if(!band||!usable())return;
    // The private page revalidates the individual grant held in this tab.
    const url=new URL(gameId[0]==='P'?'view.html':'checkin.html',location.href);
    url.searchParams.set('id',gameId);
    location.assign(url.href);
  }
  function showBoard(){
    if(!lastBoard||!usable())return;
    const options=band?{audience:true,viewerName}:{broadcast:route(epoch)};
    if(band&&lastBoard.nameLogin){
      options.onLogin=loginByName;
      options.loginLabel=viewerName?viewerName+' · 조회':'로그인';
    }
    display.show(lastBoard,{onClose:close,onRetry:refresh,...options});
  }
  function retry(text){
    message(text);
    el('retry').hidden=false;
    el('retry').textContent='다시 확인';
  }
  async function refresh(){
    if(inFlight||!usable()||!read)return;
    clearTimeout(timer);
    const version=epoch;
    inFlight=true;
    el('retry').hidden=true;
    try{
      const {data}=await read({action:'board',gameId,...(token?{token}:{})});
      if(version!==epoch||!usable())return;
      if(!data?.board||data.operator!==false||data.session)stale();
      lastBoard=data;showBoard();
      failures=0;
      message('');
      timer=setTimeout(refresh,band?10000:3000);
    }catch(e){
      if(version!==epoch)return;
      reset();
      if(['functions/permission-denied','functions/unauthenticated','functions/not-found',
          'functions/invalid-argument','functions/failed-precondition'].includes(e?.code)){
        stop();
        message(owner?'이 계정에서 열 수 없는 경기입니다.':'공유가 끝났습니다. 새 대진판 링크를 요청하세요.');
        el('login').hidden=!owner;
      }else{
        retry('연결을 확인하고 있습니다.');
        if(++failures<=3)timer=setTimeout(refresh,3000*failures);
      }
    }finally{if(version===epoch)inFlight=false;}
  }
  function account(user){
    reset();closed=false;uid=user?.uid||'';
    el('login').hidden=!!uid;
    el('retry').hidden=true;
    if(!uid)return message('경기를 저장한 계정으로 로그인하세요.');
    message('대진을 확인하고 있습니다.');
    refresh();
  }
  function hide(){
    reset();
    if(!closed)message('대진을 다시 확인하고 있습니다.');
  }
  async function load(){
    const root='https://www.gstatic.com/firebasejs/10.12.0/';
    const [apps,f]=await Promise.all([import(root+'firebase-app.js'),import(root+'firebase-functions.js')]);
    const app=apps.getApps().find(a=>a.name==='roster-cloud')||apps.initializeApp(window.KokMatchFirebaseConfig,'roster-cloud');
    const fn=f.getFunctions(app,'us-central1');
    read=f.httpsCallable(fn,'mintonVault',{timeout:12000});
    if(!band){
      request=f.httpsCallable(fn,'vaultBroadcast',{timeout:15000});
      lines=f.httpsCallable(fn,'vaultVoiceLine',{timeout:105000});
    }
    if(owner){
      api=await import(root+'firebase-auth.js');
      auth=api.getAuth(app);
      api.onAuthStateChanged(auth,account,()=>account(null));
    }else refresh();
  }
  el('login').onclick=async()=>{
    const provider=new api.GoogleAuthProvider();
    provider.setCustomParameters({prompt:'select_account'});
    el('login').disabled=true;
    try{
      const result=await api.signInWithPopup(auth,provider);
      if(closed||result.user.uid!==uid)account(result.user);
    }catch{message('Safari 또는 Chrome에서 팝업을 허용하고 로그인하세요.');}
    finally{el('login').disabled=false;}
  };
  el('forget').onclick=()=>{stop();message('이 탭에 저장한 대진판 링크를 지웠습니다.');};
  el('retry').onclick=()=>{
    if(!read)return location.reload();
    closed=false;failures=0;
    if(navigator.onLine===false)return retry('인터넷 연결을 확인하세요.');
    message('대진을 확인하고 있습니다.');
    refresh();
  };
  document.addEventListener('visibilitychange',()=>document.hidden?hide():refresh());
  window.addEventListener('offline',()=>{hide();if(!closed)retry('인터넷 연결을 확인하세요.');});
  window.addEventListener('online',refresh);
  window.addEventListener('pagehide',hide);
  window.addEventListener('pageshow',refresh);
  window.addEventListener('hashchange',()=>location.reload());
  load().catch(()=>{read=null;retry('대진판을 불러오지 못했습니다.');});
})();
