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
    if(ranks[0]?.score>named.length/2&&ranks[0].score!==ranks[1]?.score)return ranks[0].club;
    // A newly signed-in device can still have an empty local roster cache.
    // Pass the majority club name only. The server resolves its own members.
    const names=named.map(p=>trim(p.club)).filter(Boolean);
    const name=names.find(n=>names.filter(v=>v===n).length>named.length/2);
    return name?{name,members:[]}:null;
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
      if(_liveOn||_liveId||_teamParticipantSourceRsvpId)return {legacy:true};
      return project(mode,_buildLiveState(),sourceClub(currentParticipants,rosters.clubs),_rsvpMemberId);
    }
    if(!_dailyPlayers.length)return null;
    if(_dailyCheckinId)return {legacy:true};
    const s=_dailyCheckinPayload(),club=_dailyOfficialArrivalRoster();
    const chosen=club&&_dailySessionClubName===club.name?club:sourceClub(s.players,rosters.clubs);
    return project(mode,s,chosen,_rsvpMemberId);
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
  const screenTitle=el(heading,'h2','내 경기','grow');
  screenTitle.id='vaultTitle';
  const refresh=button(heading,'새로고침',()=>load(),'quiet');
  if(!home)button(heading,'닫기',()=>panel.close(),'quiet');
  const account=el(panel,'div',null,'line'),status=el(panel,'p'),body=el(panel,'div');
  status.setAttribute('role','status');
  let epoch=0,client,loading,busy=false,shown='',expiry;
  const visible=()=>home||panel.open;
  function note(text='',error=false){status.textContent=text;status.className=error?'error':'ok';}
  // The preparation screen keeps only an idempotency key and a pointer.
  // Once saved, all play and invitations use the same server room.
  const params=new URLSearchParams(location.search);
  const importing=!!home&&params.get('from')==='chat';
  let deepShare=home?params.get('share'):'',intent='',saveTask=null;
  const sample=()=>params.has('sample')||mode==='team'&&isTeamSampleMode();
  function marker(){
    if(!entry||sample())return null;
    const team=mode==='team';
    if(team?(!currentMatches.length||!currentSettings?.teamMode||_liveOn||_liveId||_teamParticipantSourceRsvpId):
      (!_dailyOperationStarted||!_dailyOperationStartedAt||_dailyCheckinId))return null;
    const m=team?currentSettings.vault:_dailyVault;
    if(!m||!team&&m.at!==_dailyOperationStartedAt||!/^[a-f0-9]{32}$/.test(m.key)||
      m.gameId&&(!gameOk(m.gameId)||m.gameId[0]!== (team?'P':'N')))return null;
    return m;
  }
  function prepare(at){
    if(!entry||sample())return;
    const m={at:at||Date.now(),key:Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')};
    if(mode==='team')currentSettings.vault=m;
    else if(!_dailyCheckinId)_dailyVault=m;
  }
  function started(at){
    if(mode!=='daily'||_dailyCheckinId||_dailyFinishMode||sample())return;
    prepare(at);
    queueMicrotask(()=>{if(marker()?.at===at)created();});
  }
  function persist(){
    try{
      if(mode==='team'){if(_teamAssignmentBusy)scheduleSave();else saveState();}
      else dailySave({preserveServerQueue:true});
    }catch{ /* Device storage failure must not cancel the cloud save. */ }
  }
  function open(){
    if(entry&&!panel.open)panel.showModal();
  }
  function created(){
    if(!marker())return;
    intent='';open();persist();load();
  }
  function route(to){
    const m=marker();
    if(!m)return false;
    if(to==='operate'&&gameOk(m.gameId)){
      location.assign(href(m.gameId,false));return true;
    }
    intent=to;open();load();return true;
  }
  function offlineChoice(m){
    if(!m||m.sent||m.gameId)return;
    button(body,'이 기기에서만 계속',()=>{
      if(busy||marker()!==m)return;
      if(mode==='team')delete currentSettings.vault;
      else _dailyVault=null;
      persist();panel.close();
    },'quiet');
  }
  function defaultTitle(draft){
    return cleanTitle([draft.session.arrivalClub,modeTitle(draft.mode),day().slice(5).replace('-','.')].filter(Boolean).join(' '));
  }
  function importForm(){
    const box=el(body,'section');
    el(box,'h3','대화에서 만든 대진');
    el(box,'p','대진 파일을 선택하면 위 계정의 내 경기에 저장합니다.');
    const file=el(box,'input');
    file.type='file';file.accept='.json,application/json';
    file.setAttribute('aria-label','새 대진 파일');file.id='vaultDrawFile';
    file.onchange=()=>run(async current=>{
      const input=file.files[0];file.value='';
      if(!input||input.size>8*1024*1024)throw Error('file');
      const draft=JSON.parse(await input.text());
      const {format,mode,session,officials}=draft,title=cleanTitle(draft.title);
      if(format!=='minton-draw-v1'||!['team','daily'].includes(mode)||!title||!session||
        !Array.isArray(officials)||draft.title!==title||session.gameId||session.serverSessionId)throw Error('format');
      const key=await saveId({mode,title,session});
      if(!current())return;
      const saved=await client.call({action:'save',mode,title,session,officials,saveId:key});
      if(!current())return;
      if(!gameOk(saved?.gameId))throw Error('save');
      await load('내 경기에 저장했습니다.',saved.gameId);
    });
  }
  async function sync(m,serial,uid){
    const current=()=>marker()===m&&client.auth.currentUser?.uid===uid&&serial===epoch&&visible();
    if(!current())return;
    if(!m.gameId){
      const draft=localGame();
      if(!draft||draft.legacy||!current())throw Error('draft');
      const title=m.title||defaultTitle(draft);
      // Bind uncertain retries to the same principal. Do not transfer a draft on account change.
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(m.key+uid));
      const principal=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
      if(!current())return;
      if(m.account&&m.account!==principal)throw {code:'permission-denied'};
      const wasSent=!!m.sent;
      m.title=title;m.account=principal;m.sent=true;persist();
      note('내 경기에 자동 저장 중…');
      if(!saveTask||saveTask.key!==m.key){
        const task={key:m.key};
        task.promise=client.call({action:'save',...draft,title,saveId:m.key})
          .finally(()=>{if(saveTask===task)saveTask=null;});
        saveTask=task;
      }
      let saved;
      try{saved=await saveTask.promise;}
      catch(e){
        if(current()&&!wasSent&&['permission-denied','unauthenticated','invalid-argument'].includes(String(e.code).split('/').pop())){
          delete m.sent;delete m.account;persist();
        }
        throw e;
      }
      if(!gameOk(saved?.gameId))throw Error('save');
      if(marker()===m){m.gameId=saved.gameId;persist();}
    }
    return current()?m.gameId:null;
  }
  if(entry)globalThis.MintonVault={prepare,started,created,marker,owns:()=>!!marker(),
    creating:()=>!!marker()&&visible(),
    operate:()=>route('operate'),share:()=>route('share')};
  function reset(){
    screenTitle.textContent='내 경기';
    epoch++;clearTimeout(expiry);busy=false;shown='';refresh.disabled=false;
    account.hidden=false;account.replaceChildren();body.replaceChildren();note();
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
    reset();const serial=epoch,m=marker();
    delete panel.dataset.saved;
    note('내 경기 확인 중…');
    try{
      if(!client)await (loading??=connect().finally(()=>{loading=null;}));
      if(serial!==epoch||!visible())return;
      const {auth,api,call}=client;
      shown=auth.currentUser?.uid||'';
      if(!shown){
        note(m?'로그인하면 이번 대진을 자동 저장합니다.':'');
        el(body,'p','휴대폰과 아이패드에서 같은 Google 계정으로 로그인하면 저장한 경기를 이어갈 수 있어요.');
        button(body,'Google로 로그인',()=>run(async()=>{
          const provider=new api.GoogleAuthProvider();
          provider.setCustomParameters({prompt:'select_account'});
          await api.signInWithPopup(auth,provider);
        }),'primary');
        offlineChoice(m);
        return;
      }
      el(account,'p',auth.currentUser.email||'로그인됨','grow');
      button(account,'로그아웃',()=>run(()=>api.signOut(auth)),'quiet');
      if(m){
        lock(true);
        highlight=await sync(m,serial,shown);
        if(serial!==epoch||!visible()||!highlight||marker()!==m)return;
        success='내 경기 저장 완료 · 밴드에 올릴 때는 ‘공유’를 누르세요.';
      }
      const result=await call({action:'list'});
      if(serial!==epoch||!visible()||shown!==auth.currentUser?.uid)return;
      const games=array(result.games);
      note(highlight&&!games.some(g=>g.gameId===highlight)?'저장된 경기를 아직 확인하지 못했습니다. 새로고침해 주세요.':success);
      const found=games.find(g=>g.gameId===highlight);
      if(m&&!found)throw {code:'not-found'};
      if(found)panel.dataset.saved=highlight;
      lock(false);
      const target=deepShare||intent==='share'&&highlight;
      intent='';
      if(target){
        const game=games.find(g=>g.gameId===target&&g.expiresAt>Date.now());
        if(deepShare){deepShare='';history.replaceState(null,'',location.pathname);}
        if(game&&gameOk(game.gameId))return access(game);
        note('공유할 경기를 찾지 못했습니다. 계정과 운영 기간을 확인하세요.',true);
      }
      renderList(games,highlight);
    }catch(e){
      if(serial!==epoch)return;
      lock(false);note(message(e),true);
      if(m){
        button(body,'다시 확인',()=>load(),'primary');
        offlineChoice(m);
        link(body,'전체 목록','vault.html','quiet');
      }
    }
  }
  function renderList(games,savedId){
    body.replaceChildren();clearTimeout(expiry);
    if(home){
      if(importing&&!savedId)importForm();
      const row=el(body,'section',null,'line');
      link(row,'팀전 준비','./team.html','grow');
      link(row,'자유운동 준비','./index.html','grow');
    }else if(!savedId||!games.some(g=>g.gameId===savedId)){
      const box=el(body,'section');
      let draft;
      try{draft=localGame();}catch{el(box,'p','현재 경기 정보를 열 수 없습니다. 대진을 확인해 주세요.');}
      if(draft?.legacy)el(box,'p','이미 공유한 경기는 기존 링크로 운영하세요. 중복 저장을 막았습니다.');
      else if(draft&&(mode==='team'||_dailyOperationStarted)){
        const n=draft.mode==='team'?draft.session.matches.length+'경기':draft.session.players.length+'명';
        const label=[draft.session.arrivalClub,modeTitle(mode),n].filter(Boolean).join(' · ');
        el(box,'h3',label);
        el(box,'p','여기서 저장한 뒤 아래의 ‘운영’에서 이어 가세요. 변경 사항은 자동 저장됩니다.');
        button(box,'현재 '+modeTitle(mode)+' 저장',()=>saveForm(box,draft),'accent');
      }else{
        el(box,'p',mode==='team'?'청홍전 대진을 만들면 여기에 자동 저장됩니다.':'자유운동을 시작하면 여기에 자동 저장됩니다.');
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
      if(g.gameId===savedId)box.className='links';
      el(row,'h3',g.title,'grow');
      if(expired||!g.title.includes(modeTitle(g.mode)))el(row,'span',expired?'보관 중':modeTitle(g.mode),'tag');
      el(box,'p',[g.count?g.count+'명':'',g.completed?g.completed+'경기 완료':'',when(g.updatedAt)+' 저장'].filter(Boolean).join(' · '));
      const actions=el(box,'div',null,'line');
      if(expired){
        // Archived games remain readable by their owner, without new invitations.
        link(actions,'기록 보기',href(g.gameId,true),'grow');
        continue;
      }
      link(actions,'운영',href(g.gameId,false),'primary grow');
      button(actions,'공유',()=>access(g),'grow');
    }
    panel.scrollTop=0;
  }
  function saveForm(box,draft){
    box.replaceChildren();
    const label=el(box,'label','경기 이름'),input=el(label,'input');
    input.maxLength=48;
    input.value=defaultTitle(draft);
    el(box,'p','새 비공개 경기를 만듭니다. 30일 동안 운영할 수 있어요. 밴드 링크를 공유하면 명부에 지정한 임원이 운영할 수 있어요.');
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
      if(mode==='team'||_dailyOperationStarted){
        prepare(mode==='daily'?_dailyOperationStartedAt:undefined);
        const m=marker();
        if(m){m.gameId=result.gameId;persist();}
      }
      await load('저장했습니다. ‘운영’에서 이어 가세요.',result.gameId);
    }),'primary grow');
    button(row,'취소',()=>load(),'quiet');
  }
  function access(game,choice){
    return run(async current=>{
      const shares=await client.call({action:'access',gameId:game.gameId,...(choice?{choice}:{})});
      if(current())showAccess(game,shares,'',!!choice);
    });
  }
  function showAccess(game,shares,notice='',staffOpen=false){
    note(notice);body.replaceChildren();
    account.hidden=true;screenTitle.textContent='공유';
    const row=el(body,'div',null,'line');
    el(row,'h3',game.title,'grow');
    button(row,'경기 목록',()=>load(),'quiet');
    // The group URL never includes a private pass. Name entry is offered
    // only with a verified club directory. Legacy boards stay read-only.
    const band=el(body,'section',null,'band');
    const actions=el(body,'div',null,'line');
    link(actions,'운영',href(game.gameId,false),'primary grow');
    const staff=el(body,'details',null,'staff');
    el(staff,'summary','임원 권한 관리');
    staff.open=staffOpen;
    el(staff,'p',shares.bandNames?'회수하면 이 경기의 이름 로그인과 개인 운영 링크가 함께 중지됩니다.':'개인 운영 링크는 필요한 경우에만 따로 보냅니다.','staff-note');
    const output=el(staff,'div');
    const choices=array(shares.choices);
    if(choices.length){
      const label=el(band,'label','임원 명부');
      const select=el(label,'select');
      select.setAttribute('aria-label','임원 명부');
      el(select,'option','클럽 선택 · 미선택 시 조회만').value='';
      for(const c of choices)el(select,'option',c.name+' · 임원 '+c.count+'명').value=c.choice;
      select.value=shares.choice||'';
      select.onchange=()=>{
        const value=select.value;
        select.value=shares.choice||'';
        if(!busy)access(game,value);
      };
    }else if(shares.rosterName){
      el(staff,'strong',shares.rosterName+' · 임원 '+array(shares.officials).length+'명');
    }
    const login=!!shares.canUseNames;
    const published={memberId:'@band',enabled:!!shares.bandExpiresAt,expiresAt:shares.bandExpiresAt};
    const legacy=shares.boardEnabled?[{memberId:'@board',name:'이전 조회 링크',enabled:true,revokeOnly:true}]:[];
    for(const p of [published,...array(shares.officials),...array(shares.former),...legacy]){
      const board=p.memberId==='@band';
      const viaName=!board&&!p.revokeOnly&&shares.bandNames&&!p.blocked;
      const box=el(board?band:staff,'section',null,'line person');
      const name=el(box,'strong',board?'밴드 게시용':p.name,'grow');
      if(p.revokeOnly)el(name,'small','이전 링크 · 회수만 가능');
      else if(board){
        const club=shares.rosterName?shares.rosterName+' · ':'';
        if(p.enabled)el(name,'small',when(p.expiresAt)+'까지 · '+(shares.bandNames?'이름으로 로그인':'조회 전용'));
        el(name,'small',login?club+'본인 이름을 누르면 바로 입장합니다. 지정된 임원은 운영할 수 있어요.':'회원 입장 · '+(choices.length?'임원 명부를 선택하세요.':'연결된 명부에 운영 가능한 임원이 없습니다.'));
        if(login&&p.enabled&&!shares.bandNames)el(name,'small','이전 링크는 조회 전용입니다. 운영하려면 새 링크를 발급하세요.');
        if(login)el(name,'small','임원 이름을 누르면 누구나 운영할 수 있어요. 밴드 안에서만 공유하세요.');
        if(!p.enabled)el(name,'small','최대 48시간');
      }else el(name,'small',viaName?'이름 로그인'+(p.enabled?' · 개인 링크 사용 중':''):p.blocked&&!p.enabled?'운영 중지':'임원 운영'+(p.enabled?' · '+when(p.expiresAt)+'까지':''));
      function change(action,restore=false){
        if(busy)return;
        if(p.enabled||action==='revoke'||restore){
          const impact=board?'기존 밴드 링크와 이 링크로 로그인한 임원의 운영이 중지됩니다. ':
            p.memberId==='@board'?'이전 조회 링크가 만료됩니다. ':restore?p.name+' 님의 운영을 다시 허용할까요?':
            action==='revoke'?p.name+' 님의 이 경기 운영을 중지합니다. ':p.name+' 님의 기존 개인 링크가 만료됩니다. ';
          if(!confirm(restore?impact:impact+(action==='revoke'?'회수할까요?':'새 링크를 발급할까요?')))return;
        }
        const clipboard=board&&action==='invite'?bandClipboard():null;
        run(async current=>{
          output.replaceChildren();bandOutput.replaceChildren();clearTimeout(expiry);
          const gameId=game.gameId,memberId=p.memberId;
          const choice=shares.choice?{choice:shares.choice}:{};
          const result=await client.call({action,gameId,memberId,revision:shares.revision,...(action==='invite'?choice:{}),
            ...(board&&action==='invite'?{nameLogin:login,memberLogin:true}:{}),...(restore?{restoreName:true}:{})});
          if(!current())return;
          const updated=await client.call({action:'access',gameId,...choice});
          if(!current())return;
          const freshBox=showAccess(game,updated,restore?'운영을 다시 허용했습니다.':action==='revoke'?'회수했습니다.':'',!board);
          if(action==='invite'&&!restore){
            if(result.revision!==updated.revision){note('상태가 다시 변경됐습니다. 링크를 확인해 주세요.',true);return;}
            if(!result.token)throw Error('missing invite');
            const url=href(gameId,board,result.token);
            if(board){
              if(!(updated.bandExpiresAt>Date.now())||updated.bandNames!==login)throw Error('expired');
              const target=new URL(url);
              target.searchParams.set('band','1');
              await bandLink(freshBox.bandOutput,target.href,current,updated.bandExpiresAt,clipboard);
            }else linkOptions(freshBox.output,p.name,url);
          }
        }).finally(()=>clipboard?.cancel());
      }
      if(board){
        if(!p.enabled){
          button(box,'밴드 링크 복사',()=>change('invite'),'primary grow');
          continue;
        }
        button(box,'공유 링크 복사',()=>{
          if(busy||!box.isConnected)return;
          if(!shares.bandVersion)return note('공유 상태를 새로고침해 주세요.',true);
          if(!shares.bandCopyReady){
            const existing=bandOutput.querySelector('input[data-original]');
            if(existing)return existing.focus();
            clearTimeout(expiry);bandOutput.replaceChildren();
            el(bandOutput,'small','이전에 발급한 링크예요. 밴드나 카톡에 보낸 원래 주소를 한 번만 붙여 넣으세요.');
            const field=el(bandOutput,'input');
            field.dataset.original='';field.type='url';field.autocomplete='off';field.spellcheck=false;
            field.setAttribute('aria-label','기존 공유 주소');field.placeholder='공유 주소 붙여넣기';
            const attach=()=>{
              if(busy||!field.isConnected)return;
              const original=originalPost(game.gameId,field.value);
              field.value='';
              if(!original)return note('이 경기의 원래 공유 주소 전체를 붙여 넣으세요.',true);
              copyCurrent(original);
            };
            button(bandOutput,'확인 후 복사',attach,'accent');
            field.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();attach();}};
            field.focus();return;
          }
          copyCurrent();
        },'primary grow');
        function copyCurrent(original){
          const clipboard=bandClipboard();
          run(async current=>{
            clearTimeout(expiry);bandOutput.replaceChildren();
            const gameId=game.gameId,version=shares.bandVersion;
            let result;
            try{
              result=await client.call({action:'copyBand',gameId,version,...(original?{original}:{})});
            }catch(e){
              if(!current())return;
              const code=String(e?.code||'').split('/').pop();
              if(code==='aborted'||code==='failed-precondition'){
                const updated=await client.call({action:'access',gameId});
                if(current())showAccess(game,updated,'공유 상태가 바뀌었습니다. 현재 링크를 확인해 주세요.');
              }else if(original&&code==='permission-denied')note('현재 사용 중인 공유 주소와 일치하지 않습니다.',true);
              else throw e;
              return;
            }
            if(!current()||!box.isConnected)return;
            const address=verifiedPost(gameId,shares,result);
            if(!address)return note('링크가 변경되었거나 만료됐습니다. 새로고침해 주세요.',true);
            shares.bandCopyReady=true;
            note();
            await bandLink(bandOutput,address,current,result.expiresAt,clipboard);
          }).finally(()=>clipboard?.cancel());
        }
        const manage=el(box,'details',null,'band-manage');
        el(manage,'summary','링크 관리');
        const tools=el(manage,'div',null,'line');
        button(tools,'새 링크 발급',()=>change('invite'),'grow');
        button(tools,'회수',()=>change('revoke'),'remove grow');
        continue;
      }
      if(p.blocked&&!p.revokeOnly)button(box,'다시 허용',()=>change('invite',true),'accent');
      else if(!p.revokeOnly&&!viaName)button(box,p.enabled?'재발급':'개인 링크',()=>change('invite'),'accent');
      if(p.enabled||viaName)button(box,'회수',()=>change('revoke'),'remove');
    }
    const bandOutput=el(band,'div');
    if(shares.rosterMissing)el(staff,'p','연결한 명부를 찾을 수 없습니다. 명부 소유 계정을 확인하세요.');
    else if(!array(shares.officials).length){
      if(shares.rosterName)el(staff,'p',shares.rosterName+' 명부에서 임원을 지정하면 여기에 표시됩니다.');
      else if(!choices.length)el(staff,'p','현재 등록된 임원이 없습니다. 본인 계정으로 운영할 수 있어요.');
    }
    panel.scrollTop=0;return {output,bandOutput};
  }
  function originalPost(gameId,value){
    const url=String(value||'').trim(),token=url.split('#board=')[1];
    if(!/^[a-f0-9]{64}$/.test(token||''))return;
    const target=new URL(href(gameId,true,token));
    target.searchParams.set('band','1');
    if(url===target.href)return token;
  }
  function verifiedPost(gameId,shares,result){
    if(!result||result.gameId!==gameId||!shares.bandVersion||result.version!==shares.bandVersion||
       result.expiresAt!==shares.bandExpiresAt||!(result.expiresAt>Date.now())||
       typeof result.token!=='string'||!/^[a-f0-9]{64}$/.test(result.token))return;
    const target=new URL(href(gameId,true,result.token));
    target.searchParams.set('band','1');
    return target.href;
  }
  function bandClipboard(){
    // WebKit requires a gesture at write(), before the async invite and revision checks.
    // Never supply clipboard data until the board grant is verified.
    try{
      if(typeof ClipboardItem!=='function'||!navigator.clipboard?.write)return;
      let resolve,reject;
      const ready=new Promise((ok,no)=>{resolve=ok;reject=no;});
      ready.catch(()=>{});
      const result=navigator.clipboard.write([new ClipboardItem({'text/plain':ready})]).then(()=>true,()=>false);
      return {write:url=>{resolve(new Blob([url],{type:'text/plain'}));return result;},
        cancel:()=>reject(Error('no verified link'))};
    }catch{}
  }
  async function bandLink(box,url,current,until,clipboard){
    const valid=()=>box.isConnected&&current()&&Date.now()<until;
    if(!valid())return;
    const line=el(box,'div',null,'line');
    const result=el(line,'small','복사 중…','grow');
    result.setAttribute('role','status');
    const copy=async prepared=>{
      if(!valid()||line.parentNode!==box)return;
      try{
        if(prepared){if(!await prepared.write(url))throw Error('copy failed');}
        else await navigator.clipboard.writeText(url);
        if(valid()&&line.parentNode===box){
          box.querySelector('input')?.remove();
          result.textContent='복사 완료 · 밴드 게시글에 붙여 넣으세요.';
        }
      }catch{
        if(!valid()||line.parentNode!==box)return;
        result.textContent='아래 주소를 길게 눌러 복사하세요.';
        const field=box.querySelector('input')||el(box,'input');
        field.readOnly=true;field.value=url;field.setAttribute('aria-label','밴드 게시용 링크');field.select();
      }
    };
    if(typeof navigator.share==='function')button(line,'공유하기',async()=>{
      if(!valid()||line.parentNode!==box)return;
      try{await navigator.share({title:'민턴LIVE',text:'지금 경기와 다음 대진',url});}
      catch(err){if(err.name!=='AbortError'&&valid())result.textContent='링크를 복사해 밴드에 붙여 넣으세요.';}
    },'accent');
    clearTimeout(expiry);
    expiry=setTimeout(()=>box.replaceChildren(),Math.min(120000,Math.max(0,until-Date.now())));
    await copy(clipboard);
  }
  function linkOptions(box,name,url){
    const area=el(box,'div',null,'links');
    el(area,'h3',name+' 전용 링크');
    el(area,'p',typeof navigator.share==='function'?'공유 메뉴에서 카카오톡을 선택하세요.':'링크를 복사해 카카오톡으로 보내세요.');
    const row=el(area,'div',null,'line');
    if(typeof navigator.share==='function')button(row,'카톡 등으로 공유',async()=>{
      try{await navigator.share({title:'민턴LIVE',text:name+' 전용',url});}
      catch(e){if(e.name!=='AbortError'&&area.isConnected)note('링크를 복사해 전달하세요.');}
    },'primary grow');
    button(row,'링크 복사',async()=>{
      try{await navigator.clipboard.writeText(url);if(area.isConnected)note('링크를 복사했습니다. 카톡에 붙여 넣으세요.');}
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
    panel.onclose=()=>{if(!panel.open){intent='';reset();}};
    window.addEventListener('online',()=>{const m=marker();if(m&&!m.gameId&&visible()&&!busy)load();});
  }
  window.addEventListener('pagehide',reset);
  window.addEventListener('pageshow',e=>{if(e.persisted&&visible())load();});
  if(home)load();
})();
