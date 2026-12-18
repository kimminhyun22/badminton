// Account-owned games. The old publisher keeps its own URL, lifecycle and data.
(function(){
  'use strict';
  const array=x=>Array.isArray(x)?x.filter(Boolean):[];
  const pick=(obj,keys)=>Object.fromEntries(keys.split(' ').filter(k=>obj[k]!=null).map(k=>[k,obj[k]]));
  const idOk=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(s);
  const gameOk=id=>typeof id==='string'&&/^[PN][0-9a-f]{32}$/.test(id);
  const trim=s=>String(s||'').trim().normalize('NFC');
  const day=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const modeTitle=mode=>mode==='team'?'청홍전':'자유운동';
  const cleanTitle=s=>trim(s).replace(/[\x00-\x1f<>@#?=&/\\]/g,' ').replace(/\s+/g,' ').trim().slice(0,48);
  const when=ms=>Number.isFinite(ms)&&ms>0?new Date(ms).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Seoul'}):'';
  const play=id=>id.startsWith('P')?'view.html':'checkin.html';
  function href(id,board,token){
    if(!gameOk(id))throw Error('game');
    const url=new URL(board?'vault-board.html':play(id),location.href);
    url.searchParams.set('id',id);
    if(token===undefined)url.searchParams.set('owner','1');
    else{
      if(typeof token!=='string'||!/^[0-9a-f]{64}$/.test(token))throw Error('link');
      url.hash=(board?'board':'staff')+'='+token;
    }
    return url.href;
  }
  function project(mode,source,club,derive){
    const team=mode==='team';
    const session=pick(source,team?
      'kind appMode matchMode expansionSupport title eventLabel members isTeam teamBlue teamWhite blueWins whiteWins currentRound matches courts pointSystem quality gamesPerPlayer lateMode':
      'event players serverRuntime reservations completedLog statuses capabilities pauseRevision');
    const players=team?[...array(session.members?.blue),...array(session.members?.red)]:array(session.players);
    if(team&&(!array(session.matches).length||session.matchMode!=='team')||!players.length)return null;
    const clubName=trim(club?.name);
    session.arrivalClub=clubName;
    if(!team)session.arrivalCandidates=array(source.arrivalCandidates).filter(c=>
      c.kind==='existing'?players.some(p=>p.id===c.playerId):c.kind==='roster'&&clubName&&trim(c.club)===clubName);
    const officials=[],seen=new Set(),used=new Set();
    function add(p){
      const name=trim(p.name||p.n),memberId=p.memberId||p.id;
      if(name&&idOk(memberId)&&!seen.has(name)&&!used.has(memberId)){
        seen.add(name);used.add(memberId);officials.push({name,memberId});
      }
    }
    const flagged=team?['clubOfficials','temporaryOperators','leaders'].flatMap(k=>array(source.officials?.[k])):[];
    const roster=array(club?.members);
    for(const p of players){
      const name=trim(p.n||p.name),id=p.memberId||p.id;
      const member=roster.find(r=>trim(r.name)===name&&(!r.memberId||r.memberId===id));
      if(member?.membershipStatus==='withdrawn')continue;
      if(p.isClubOfficial||p.isLeader||p.isSub||p.isTemporaryOperator||p.isTemporaryOfficial||
        member?.isClubOfficial||flagged.some(f=>f.memberId===id&&trim(f.name)===name))add(p);
    }
    // Non-playing officers are link recipients, never new players.
    for(const m of roster){
      if(!m.isClubOfficial||m.membershipStatus==='withdrawn'||!m.name)continue;
      if(players.some(p=>trim(p.name||p.n)===trim(m.name)))continue;
      add({name:m.name,memberId:m.memberId||derive({name:m.name,club:clubName})});
    }
    return {mode,session,officials};
  }
  function sourceClub(rows,clubs){
    const named=rows.filter(p=>!p.isGuest);
    const ranks=array(clubs).map(club=>({club,score:named.filter(p=>p.clubId?p.clubId===club.id:
      p.club?trim(p.club)===trim(club.name):p.memberId&&array(club.members).some(m=>m.memberId===p.memberId)).length}))
      .sort((a,b)=>b.score-a.score);
    return ranks[0]?.score>named.length/2?ranks[0].club:null;
  }
  async function saveId({title,mode,session}){
    // Deliberately ignore elapsed clocks, live publication details and device time zones.
    const key=mode==='team'?session.matches.map(m=>[m.court,m.round,m.t1,m.t2]):
      session.players.map(p=>p.id).sort();
    const bytes=new TextEncoder().encode(JSON.stringify([day(),title,mode,key]));
    const result=await crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(result).slice(0,16),b=>b.toString(16).padStart(2,'0')).join('');
  }
  if(typeof module==='object'&&module.exports){module.exports={project,sourceClub,saveId,href};return;}
  const entry=document.getElementById('myGames'),home=document.getElementById('vaultHome');
  if(!entry&&!home)return;
  const mode=(entry||home).dataset.vault;
  function localGame(){
    if(home||new URLSearchParams(location.search).has('sample'))return null;
    if(mode==='team'){
      if(!currentMatches.length||!currentSettings?.teamMode||isTeamSampleMode())return null;
      if(typeof _liveOn!=='undefined'&&_liveOn)return {legacy:true};
      return project(mode,_buildLiveState(),sourceClub(currentParticipants,rosters.clubs),_rsvpMemberId);
    }
    if(!_dailyPlayers.length)return null;
    if(_dailyCheckinId&&!_dailyCheckinExpired())return {legacy:true};
    const s=_dailyCheckinPayload(),club=_dailyOfficialArrivalRoster();
    const chosen=club&&(_dailySessionClubName===club.name||sourceClub(s.players,rosters.clubs)===club);
    return project(mode,s,chosen?club:null,_rsvpMemberId);
  }
  function el(root,tag,text,cls){
    const n=document.createElement(tag);
    if(text!=null)n.textContent=text;
    if(cls)n.className=cls;
    root.append(n);return n;
  }
  function button(root,label,act,cls){
    const b=el(root,'button',label,cls);b.type='button';b.onclick=act;return b;
  }
  function link(root,label,url,cls){
    const a=el(root,'a',label,cls);a.href=url;a.referrerPolicy='no-referrer';return a;
  }
  const panel=home||el(document.body,'dialog',null,'mv');
  if(home)home.replaceChildren();
  panel.setAttribute('aria-labelledby','vaultTitle');
  const heading=el(panel,'div',null,'line');
  el(heading,'h2','내 경기','grow').id='vaultTitle';
  const refresh=button(heading,'새로고침',()=>load(),'quiet');
  if(!home)button(heading,'닫기',()=>panel.close(),'quiet');
  const account=el(panel,'div',null,'line'),status=el(panel,'p'),body=el(panel,'div');
  status.setAttribute('role','status');
  let epoch=0,client,loading,busy=false,shown='',expiry;
  const visible=()=>home||panel.open;
  function note(text='',error=false){status.textContent=text;status.className=error?'error':'ok';}
  function reset(){
    epoch++;clearTimeout(expiry);busy=false;shown='';refresh.disabled=false;
    account.replaceChildren();body.replaceChildren();note();
  }
  function lock(value){
    busy=value;refresh.disabled=value;
    for(const b of panel.querySelectorAll('button'))if(b.textContent!=='닫기')b.disabled=value;
  }
  function message(e){
    const code=String(e?.code||'').split('/').pop();
    return ({'popup-blocked':'Safari나 Chrome에서 팝업을 허용한 뒤 로그인해 주세요.',
      'popup-closed-by-user':'로그인을 취소했습니다.','unauthenticated':'명부를 저장한 Google 계정으로 다시 로그인하세요.',
      'permission-denied':'이 계정에는 접근 권한이 없습니다. 명부 소유 계정을 확인하세요.',
      'invalid-argument':'경기 이름과 중복된 선수 이름, 임원 정보를 확인하세요.',
      'failed-precondition':'경기 상태가 바뀌었습니다. 새로고침해 주세요.',
      'aborted':'다른 기기에서 먼저 변경했습니다. 새로고침 후 다시 확인해 주세요.',
      'already-exists':'같은 경기의 저장본이 있습니다. 새로고침해 저장본을 확인하세요.',
      'resource-exhausted':'요청이 많습니다. 잠시 후 다시 시도하세요.',
      'not-found':'경기를 찾지 못했습니다. 목록을 새로고침하세요.'})[code]||
      '응답을 확인하지 못했습니다. 연결 후 새로고침해 저장·공유 상태를 확인하세요.';
  }
  async function connect(){
    const root='https://www.gstatic.com/firebasejs/10.12.0/';
    const [apps,api,f]=await Promise.all([import(root+'firebase-app.js'),import(root+'firebase-auth.js'),import(root+'firebase-functions.js')]);
    const app=apps.getApps().find(a=>a.name==='roster-cloud')||apps.initializeApp(window.KokMatchFirebaseConfig,'roster-cloud');
    const auth=api.getAuth(app);
    await auth.authStateReady();
    const call=f.httpsCallable(f.getFunctions(app,'us-central1'),'mintonVault');
    client={auth,api,call:async data=>(await call(data)).data};
    api.onAuthStateChanged(auth,u=>{
      if(visible()&&(u?.uid||'')!==shown)load();
    });
    return client;
  }
  async function run(task){
    if(busy||!visible())return;
    const serial=epoch,uid=shown;
    const current=()=>serial===epoch&&visible()&&uid===(client.auth.currentUser?.uid||'');
    if(!current())return load();
    lock(true);note('확인 중…');
    try{
      await task(current);
    }catch(e){
      if(current())note(message(e),true);
    }finally{if(epoch===serial)lock(false);}
  }
  async function load(success='',highlight=''){
    reset();const serial=epoch;
    note('내 경기 확인 중…');
    try{
      if(!client)await (loading??=connect().finally(()=>{loading=null;}));
      if(serial!==epoch||!visible())return;
      const {auth,api,call}=client;
      shown=auth.currentUser?.uid||'';
      if(!shown){
        note('');
        el(body,'p','개인 기기에서 명부를 저장한 Google 계정으로 로그인하세요. 공용 패드는 대진판 전용 링크로 여세요.');
        button(body,'Google로 로그인',()=>run(async()=>{
          const provider=new api.GoogleAuthProvider();
          provider.setCustomParameters({prompt:'select_account'});
          await api.signInWithPopup(auth,provider);
        }),'primary');
        return;
      }
      el(account,'p',auth.currentUser.email||'로그인됨','grow');
      button(account,'로그아웃',()=>run(()=>api.signOut(auth)),'quiet');
      const result=await call({action:'list'});
      if(serial!==epoch||!visible()||shown!==auth.currentUser?.uid)return;
      const games=array(result.games);
      note(highlight&&!games.some(g=>g.gameId===highlight)?'저장된 경기를 아직 확인하지 못했습니다. 새로고침해 주세요.':success);
      renderList(games,highlight);
    }catch(e){if(serial===epoch)note(message(e),true);}
  }
  function renderList(games,savedId){
    body.replaceChildren();clearTimeout(expiry);
    if(home){
      const row=el(body,'section',null,'line');
      link(row,'팀전 준비','./team.html','grow');
      link(row,'자유운동 준비','./index.html','grow');
    }else if(!savedId||!games.some(g=>g.gameId===savedId)){
      const box=el(body,'section');
      let draft;
      try{draft=localGame();}catch{el(box,'p','현재 경기 정보를 열 수 없습니다. 대진을 확인해 주세요.');}
      if(draft?.legacy)el(box,'p','이미 공유한 경기는 기존 링크로 운영하세요. 중복 저장을 막았습니다.');
      else if(draft){
        const n=draft.mode==='team'?draft.session.matches.length+'경기':draft.session.players.length+'명';
        const label=[draft.session.arrivalClub,modeTitle(mode),n].filter(Boolean).join(' · ');
        el(box,'h3',label);
        el(box,'p','여기서 저장한 뒤 아래의 ‘운영’에서 이어 가세요. 변경 사항은 자동 저장됩니다.');
        button(box,'현재 '+modeTitle(mode)+' 저장',()=>saveForm(box,draft),'accent');
      }else{
        el(box,'p',mode==='team'?'청홍전 대진을 만든 뒤 여기서 저장하세요.':'선수를 등록한 뒤 여기서 저장하세요.');
      }
      if(mode==='team'&&typeof getSlots==='function'&&getSlots().length&&!draft?.legacy){
        button(box,'기기 저장본 불러오기',()=>{panel.close();openLoadSlotModal();},'quiet');
      }
    }
    if(!games.length)el(body,'p','아직 클라우드에 저장한 경기가 없습니다.');
    games.sort((a,b)=>Number(b.gameId===savedId)-Number(a.gameId===savedId));
    for(const g of games){
      if(!gameOk(g.gameId))continue;
      const box=el(body,'section'),row=el(box,'div',null,'line'),expired=g.expiresAt<=Date.now();
      el(row,'h3',g.title,'grow');
      if(expired||!g.title.includes(modeTitle(g.mode)))el(row,'span',expired?'보관 중':modeTitle(g.mode),'tag');
      el(box,'p',[g.count?g.count+'명':'',g.completed?g.completed+'경기 완료':'',when(g.updatedAt)+' 저장'].filter(Boolean).join(' · '));
      const actions=el(box,'div',null,'line');
      if(!expired)link(actions,'운영',href(g.gameId,false),'primary grow');
      link(actions,'대진판',href(g.gameId,true),'grow');
      if(!expired)button(actions,'공유·회수',()=>access(g),'grow');
    }
    panel.scrollTop=0;
  }
  function saveForm(box,draft){
    box.replaceChildren();
    const label=el(box,'label','경기 이름'),input=el(label,'input');
    input.maxLength=48;
    input.value=cleanTitle([draft.session.arrivalClub,modeTitle(mode),day().slice(5).replace('-','.')].filter(Boolean).join(' '));
    el(box,'p','새 비공개 경기를 만듭니다. 30일 동안 운영할 수 있어요. 임원에게는 직접 공유할 때만 권한이 생깁니다.');
    const row=el(box,'div',null,'line');
    button(row,'저장하고 목록 보기',()=>run(async current=>{
      const title=cleanTitle(input.value);
      if(!title){note('경기 이름을 입력하세요.',true);input.focus();return;}
      const fresh=localGame();
      if(!fresh||fresh.legacy||await saveId({...draft,title})!==await saveId({...fresh,title})){
        note('대진이 변경됐습니다. 새로고침해 주세요.',true);return;
      }
      const key=await saveId({...fresh,title});
      if(!current())return;
      const result=await client.call({action:'save',...fresh,title,saveId:key});
      if(!current())return;
      if(!gameOk(result?.gameId))throw Error('save');
      await load('저장했습니다. ‘운영’에서 이어 가세요.',result.gameId);
    }),'primary grow');
    button(row,'취소',()=>load(),'quiet');
  }
  function access(game){
    return run(async current=>{
      const shares=await client.call({action:'access',gameId:game.gameId});
      if(current())showAccess(game,shares);
    });
  }
  function showAccess(game,shares,notice=''){
    note(notice);body.replaceChildren();
    const row=el(body,'div',null,'line');
    el(row,'h3',game.title,'grow');
    button(row,'경기 목록',()=>load(),'quiet');
    el(body,'p','링크는 최대 48시간 유효합니다. 임원 한 분에게만 해당 링크를 보내세요. 재발급하면 이전 링크는 바로 만료됩니다.');
    const output=el(body,'div');
    for(const p of [{memberId:'@board',name:'공용 패드',enabled:shares.boardEnabled,expiresAt:shares.boardExpiresAt},...array(shares.officials)]){
      const box=el(body,'section',null,'line person'),board=p.memberId==='@board';
      const name=el(box,'strong',p.name,'grow');
      el(name,'small',(board?'조회·방송 수신':'임원 운영')+(p.enabled?' · '+(p.expiresAt?when(p.expiresAt)+'까지':'사용 중'):''));
      function change(action){
        if((p.enabled||action==='revoke')&&!confirm(p.name+(board?'의':' 님의')+' 기존 링크를 '+(action==='revoke'?'회수':'만료시키고 새로 발급')+'할까요?'))return;
        run(async current=>{
          output.replaceChildren();clearTimeout(expiry);
          const gameId=game.gameId,memberId=p.memberId;
          const result=await client.call({action,gameId,memberId,revision:shares.revision});
          if(!current())return;
          const updated=await client.call({action:'access',gameId});
          if(!current())return;
          const freshBox=showAccess(game,updated,action==='revoke'?'회수했습니다.':'');
          if(action==='invite'){
            if(result.revision!==updated.revision){note('상태가 다시 변경됐습니다. 링크를 확인해 주세요.',true);return;}
            if(!result.token)throw Error('missing invite');
            linkOptions(freshBox,p.name,href(gameId,board,result.token));
          }
        });
      }
      button(box,p.enabled?'재발급':'링크 만들기',()=>change('invite'),'accent');
      if(p.enabled)button(box,'회수',()=>change('revoke'),'remove');
    }
    if(!array(shares.officials).length)el(body,'p','현재 등록된 임원이 없습니다. 본인 계정으로 운영할 수 있어요.');
    panel.scrollTop=0;return output;
  }
  function linkOptions(box,name,url){
    const area=el(box,'div',null,'links');
    el(area,'h3',name+' 전용 링크');
    const row=el(area,'div',null,'line');
    if(navigator.share)button(row,'공유',async()=>{
      try{await navigator.share({title:'민턴LIVE',text:name+' 전용',url});}
      catch(e){if(e.name!=='AbortError'&&area.isConnected)note('링크를 복사해 전달하세요.');}
    },'primary grow');
    button(row,'링크 복사',async()=>{
      try{await navigator.clipboard.writeText(url);if(area.isConnected)note('링크를 복사했습니다.');}
      catch{
        if(!area.isConnected)return;
        const field=area.querySelector('input')||el(area,'input');
        field.readOnly=true;field.value=url;field.setAttribute('aria-label','복사할 전용 링크');field.select();
      }
    },'grow');
    button(row,'닫기',()=>box.replaceChildren(),'quiet');
    clearTimeout(expiry);expiry=setTimeout(()=>box.replaceChildren(),120000);
  }
  if(entry){
    entry.onclick=()=>{panel.showModal();load();};
    panel.onclose=reset;
  }
  window.addEventListener('pagehide',reset);
  window.addEventListener('pageshow',e=>{if(e.persisted&&visible())load();});
  if(home)load();
})();
