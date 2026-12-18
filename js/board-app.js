// Read-only launcher. Only the source adapter understands game links and accounts.
(function(){
  'use strict';
  const el=id=>document.getElementById(id);
  const src=globalThis.boardSource,display=globalThis.clubBoardView;
  const storageKey='minton_display_last_v1';
  const every=10000;
  let selected='',signedIn=false,serial=0,poll,failures=0,activeOperation='';
  function remember(key){
    try{
      if(key)localStorage.setItem(storageKey,key);
      else localStorage.removeItem(storageKey);
    }catch{}
  }
  function previous(){
    try{return localStorage.getItem(storageKey)||'';}catch{return '';}
  }
  function message(text='',error=false,retry=null){
    el('message').textContent=text;
    el('message').className=error?'error':'';
    el('retry').hidden=!retry;el('retry').onclick=retry;
    el('cancel').hidden=!selected;
  }
  const describe=error=>error?.message||'연결을 확인하고 다시 시도해 주세요.';
  function busy(mode){
    activeOperation=mode;
    el('account').disabled=!!mode;
    el('showGame').disabled=!!mode;
    el('refresh').disabled=!!mode;
    el('practice').disabled=!!mode;
    el('gameLink').disabled=!!mode;
    for(const btn of el('clubs').querySelectorAll('button'))btn.disabled=!!mode;
  }
  // Keep the normal poll as fallback. Coalesce changes arriving mid-read,
  // and fence callbacks from an earlier selection even if its key is reused.
  let subscription=null,reading=0,dirty=false;
  function unsubscribe(){
    const prior=subscription;
    subscription=null;dirty=false;
    prior?.close?.();
  }
  function watchCurrent(){
    if(subscription||!src.watch||document.hidden||!selected)return;
    const token={};
    subscription=token;
    try{
      token.close=src.watch(selected,()=>{
        if(subscription!==token||document.hidden||!selected)return;
        if(reading===serial){dirty=true;return;}
        clearTimeout(poll);
        poll=setTimeout(retryView,80);
      });
    }catch{/* The fallback poll remains active if streaming is unavailable. */}
  }
  function stop(){
    unsubscribe();
    ++serial;clearTimeout(poll);selected='';failures=0;
    display?.clear();busy('');message();
  }
  function home(){
    stop();remember('');list();
  }
  function pending(job){
    return job===serial;
  }
  async function retryView(){
    if(!selected||document.hidden)return;
    clearTimeout(poll);
    const job=++serial;
    reading=job;dirty=false;
    message('대진을 확인하고 있습니다.');
    try{
      const data=await src.view(selected);
      if(!pending(job))return;
      if(!data?.board||data.operator||data.session)throw Error('회원용 대진 링크를 확인해 주세요.');
      const key=selected;
      // A display name is never forwarded as a login. Only an ordinary
      // legacy team link can lead to the separate name chooser.
      const team=/^local:([A-Z0-9]{6})$/.exec(key);
      const onLogin=team?()=>{
        if(selected===key)location.assign('./view.html?id='+team[1]+'&choose=1');
      }:null;
      display.show(data,{onClose:home,onRetry:retryView,onLogin,
        broadcast:src.receiver?{key,voices:src.voices?()=>src.voices(key):null,lines:src.lines?rows=>src.lines(key,rows):null,
          receive:()=>src.receiver(key),refresh:()=>{if(selected===key&&!reading)retryView();}}:null});
      failures=0;remember(selected);message();
      watchCurrent();
      if(!document.hidden)poll=setTimeout(retryView,dirty?80:every);
    }catch(e){
      if(!pending(job))return;
      const text=describe(e);
      unsubscribe();
      ++failures;
      display?.failed(text);
      message(text,true,retryView);
      if(!document.hidden&&failures<4)poll=setTimeout(retryView,every*failures);
    }finally{if(reading===job)reading=0;}
  }
  function choose(key){
    stop();remember('');selected=key;retryView();
  }
  function showClubs(items){
    const parent=el('clubs');parent.replaceChildren();
    el('clubsPanel').hidden=!items.length;
    for(const item of items){
      const entry=document.createElement('div');
      entry.className='club';
      const button=document.createElement('button');
      button.type='button';button.className='pick';button.textContent=item.name;
      button.onclick=()=>choose(item.key);
      if(item.detail){
        const info=document.createElement('small');
        info.textContent=item.detail;button.append(info);
      }
      entry.append(button);
      if(item.key.startsWith('local:')){
        const forget=document.createElement('button');
        forget.type='button';forget.className='forget';forget.textContent='이 기기에서 지우기';
        forget.onclick=()=>{if(confirm(item.name+' 링크를 이 기기의 대진판 목록에서 지울까요? 실제 게임은 유지됩니다.'))change('remove',item.key);};
        entry.append(forget);
      }
      parent.append(entry);
    }
  }
  async function list(resume=false){
    const job=++serial;
    message('클럽 목록을 확인하고 있습니다.');
    try{
      if(!src)throw Error('경기 연결을 불러오지 못했습니다. 인터넷 연결 후 페이지를 새로고침하세요.');
      const result=await src.list();
      if(!pending(job))return;
      signedIn=result.signedIn;
      el('account').textContent=signedIn?'Google 로그아웃':'내 클럽 불러오기';
      el('accountNote').textContent=signedIn?
        'Google 계정으로 연결했습니다. 공유한 게임은 새로고침을 눌러 확인하세요.':
        '본인 기기에서만 Google 계정으로 내 클럽을 불러오세요. 공용 패드는 회원용 링크를 이용하세요.';
      showClubs(result.clubs);
      const last=resume&&previous();
      if(last&&!el('gameLink').value&&result.clubs.some(c=>c.key===last))return choose(last);
      if(last)remember('');
      message(signedIn&&!result.clubs.length?'열 수 있는 게임이 없습니다. 회원용 링크로 열어 보세요.':'');
    }catch(e){
      if(!pending(job))return;
      message(describe(e),true,()=>list(resume));
    }finally{if(pending(job))busy('');}
  }
  async function change(action,arg){
    if(activeOperation)return;
    stop();busy(action);
    const job=serial;
    const opening=action==='add'||action==='openCode';
    message(opening?'경기 링크를 확인하고 있습니다.':'클럽 목록을 확인하고 있습니다.');
    try{
      if(!src)throw Error('경기 연결을 불러오지 못했습니다. 인터넷 연결 후 페이지를 새로고침하세요.');
      // Sign-in must start within the original tap on Safari.
      const result=await src[action](arg);
      if(!pending(job))return;
      if(opening){
        el('gameLink').value='';
        choose(result.key);
      }else{
        if(action==='signOut'||action==='remove'&&arg===previous())remember('');
        showClubs([]);
        await list();
      }
    }catch(e){
      if(pending(job))message(describe(e),true);
    }finally{if(pending(job))busy('');}
  }
  // Two groups alternate. Every player gets three rounds with different partners.
  function rehearsal(){
    stop();
    const game=++serial;
    const round=n=>Array.from({length:4},(_,court)=>{
      const cycle=Math.floor((n-1)/2),start=((n-1)%2)*16;
      const player=(lane,shift)=>'연습'+String(start+lane*4+(court+shift)%4+1).padStart(2,'0');
      return {round:n,court:court+1,ready:true,t1:[player(0,0),player(1,cycle)],
        t2:[player(2,cycle*2),player(3,cycle*3)]};
    });
    let n=1;
    function step(){
      if(!pending(game))return;
      const ended=n===7;
      display.show({clubName:'월례대회 연습',operator:false,board:{
        courts:4,pointSystem:21,gamesPerPlayer:3,round:Math.min(6,n),operationStarted:true,
        active:ended?[]:round(n),next:n<6?round(n+1):[],completed:4*(n-1),ended
      }},{onClose:home,onStep:()=>{n=ended?1:n+1;step();}});
    }
    step();
  }
  // A self-contained sound check. No session, stored club or officer token.
  async function soundCheck(){
    stop();
    const job=++serial;
    busy('load');message('3번 성우 호명을 준비하고 있습니다.');
    try{
      const data=await src.practiceVoices();
      if(!pending(job))return;
      const active=data.pack.phrases.map(({court,t1,t2})=>({court,t1,t2,round:1,callReady:true}));
      if(active.length!==2)throw Error();
      message('');
      display.show({clubName:'호명 연습 · 가명',operator:false,board:{
        courts:2,pointSystem:21,gamesPerPlayer:3,round:1,operationStarted:true,active,next:[]
      }},{onClose:()=>list(),soundCheck:true,broadcast:{key:'voice-practice',voices:()=>data}});
    }catch{
      if(pending(job))message('연습용 음성을 불러오지 못했습니다. 연결을 확인해 주세요.',true,soundCheck);
    }finally{if(pending(job))busy('');}
  }
  el('addLink').onsubmit=e=>{
    e.preventDefault();
    const text=el('gameLink').value.trim();
    if(!text)return message('회원용 링크나 경기 코드를 넣으세요.',true);
    change('add',text);
  };
  el('account').onclick=()=>change(signedIn?'signOut':'signIn');
  el('refresh').onclick=()=>{stop();list();};
  el('cancel').onclick=home;
  el('practice').onclick=rehearsal;
  if(!display){
    busy('load');
    message('대진판을 불러오지 못했습니다. 인터넷 연결 후 페이지를 새로고침하세요.',true);
    return;
  }
  if(navigator.standalone)el('install').hidden=true;
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){clearTimeout(poll);unsubscribe();}
    else if(selected)retryView();
  });
  window.addEventListener('online',()=>{if(selected)retryView();});
  window.addEventListener('pagehide',stop);
  window.addEventListener('pageshow',e=>{if(e.persisted)list(true);});
  try{navigator.serviceWorker?.register('./sw.js').catch(()=>{});}catch{}
  const params=new URLSearchParams(location.search);
  if(params.has('id')&&src?.openCode){
    const id=params.get('id');
    const safe=!location.hash&&params.getAll('id').length===1&&[...params.keys()].every(k=>k==='id'||k==='v');
    history.replaceState(null,'',location.pathname);
    if(safe)change('openCode',id);
    else message('회원용 경기 코드만 있는 링크로 열어 주세요.',true);
  }else if(params.get('practice')==='voice'){
    soundCheck();
  }else if(params.get('practice')==='1'){
    history.replaceState(null,'',location.pathname);
    rehearsal();
  }else list(true);
})();
