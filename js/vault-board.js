// BAND and the legacy display use separate credentials. Never put the selected pass in a URL.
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
    el('forget').hidden=band;
    if(band){
      document.body.classList.add('picker');
      message('명단을 불러오고 있습니다.');
      try{sessionStorage.removeItem('minton_operator_tab_'+gameId);}catch{}
    }
  }else el('home').hidden=false;
  let picking=false,lastBoard;
  function reset(){
    picking=false;lastBoard=null;
    if(band){
      el('bandNames').hidden=true;el('nameGrid').replaceChildren();
      el('nameGrid').removeAttribute('aria-busy');el('gameName').textContent='민턴LIVE';
    }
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
  function showNames(data){
    if(!Array.isArray(data.names)||data.operator!==false||data.session||data.board)stale();
    const version=epoch,grid=el('nameGrid');
    const names=[...new Set(data.names)].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true}));
    if(grid.dataset.list===JSON.stringify(names)&&!el('bandNames').hidden)return;
    grid.replaceChildren();grid.dataset.list=JSON.stringify(names);
    el('gameName').textContent=data.clubName||'민턴LIVE';
    el('bandNames').hidden=false;
    el('chooseName').textContent=names.length?'본인 이름을 눌러 주세요':'참가자를 기다리고 있어요';
    el('nameError').textContent='';
    for(const name of names){
      const button=document.createElement('button');
      button.textContent=name;button.type='button';grid.append(button);
      button.onclick=async()=>{
        if(picking||!usable()||epoch!==version)return;
        picking=true;
        clearTimeout(timer);el('nameError').textContent='';
        button.setAttribute('aria-busy','true');grid.setAttribute('aria-busy','true');
        try{
          const {data}=await read({action:'bandLogin',gameId,token,name,entry:'pick'});
          if(!usable()||epoch!==version)return;
          const allowed=data?.operator===false?/^mb_[0-9a-f]{32}$/:/^ro_[0-9a-f]{32}$/;
          if(!valid(data?.token)||data.token===token||!allowed.test(data.memberId)||data.session)stale();
          try{
            const key='minton_operator_tab_'+gameId;
            const entry=JSON.stringify({token:data.token,memberId:data.memberId,fromBand:true});
            sessionStorage.setItem(key,entry);
            if(sessionStorage.getItem(key)!==entry)throw Error('storage');
          }catch{throw Error('storage');}
          operate();
        }catch(err){
          if(epoch!==version)return;
          picking=false;
          button.removeAttribute('aria-busy');grid.removeAttribute('aria-busy');
          el('nameError').textContent=err.message==='storage'?'Safari 또는 Chrome에서 열어 주세요.':
            err.code==='functions/permission-denied'?'명단이 바뀌었습니다. 다시 확인해 주세요.':'연결을 확인하고 이름을 다시 눌러 주세요.';
          timer=setTimeout(refresh,2000);
        }
      };
    }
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
    display.show(lastBoard,{onClose:close,onRetry:refresh,broadcast:route(epoch)});
  }
  function retry(text){
    message(text);
    el('retry').hidden=false;
    el('retry').textContent='다시 확인';
  }
  async function refresh(){
    if(inFlight||picking||!usable()||!read)return;
    clearTimeout(timer);
    const version=epoch;
    inFlight=true;
    el('retry').hidden=true;
    try{
      const {data}=await read({action:'board',gameId,...(band?{entry:'pick'}:{}),...(token?{token}:{})});
      if(version!==epoch||!usable())return;
      if(picking)return;
      if(band)showNames(data);
      else{
        if(!data?.board||data.operator!==false||data.session)stale();
        lastBoard=data;showBoard();
      }
      failures=0;
      message('');
      timer=setTimeout(refresh,band?30000:3000);
    }catch(e){
      if(version!==epoch||picking)return;
      reset();
      if(['functions/permission-denied','functions/unauthenticated','functions/not-found',
          'functions/invalid-argument','functions/failed-precondition'].includes(e?.code)){
        stop();
        message(owner?'이 계정에서 열 수 없는 경기입니다.':'공유가 끝났습니다. 새 경기 링크를 요청하세요.');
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
  window.addEventListener('pageshow',e=>{
    if(band&&e.persisted)try{sessionStorage.removeItem('minton_operator_tab_'+gameId);}catch{}
    refresh();
  });
  window.addEventListener('hashchange',()=>location.reload());
  load().catch(()=>{read=null;retry('대진판을 불러오지 못했습니다.');});
})();
