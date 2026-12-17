(function(){
  'use strict';
  const KEY='badminton_rosters_v1', PREFIX='minton_roster_cloud_v1_', BACKUP='minton_roster_before_cloud_v1';
  const clone=v=>JSON.parse(JSON.stringify(v));
  function canonical(v){
    if(Array.isArray(v))return v.map(canonical);
    if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));
    return v;
  }
  const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
  function plan(local,binding){
    if(!local)return 'missing';
    if(!local.members?.length)return 'empty';
    if(binding.conflict)return 'conflict';
    if(binding.pending)return 'retry';
    return same(local,binding.base)?'clean':'save';
  }
  // File transfers generate fresh identifiers. Keep references on each device stable.
  function uniqueMembers(club){
    const names=new Map(),ids=new Set();
    for(const m of club.members){
      const name=m.name.trim();
      if(!name||names.has(name)||m.memberId&&ids.has(m.memberId))throw Error('동명이인 또는 중복 회원을 먼저 확인하세요.');
      names.set(name,m);if(m.memberId)ids.add(m.memberId);
    }
    return names;
  }
  function reconcile(source,target,receive){
    if(!source?.members?.length||!source.id||!source.name.trim())throw Error('빈 명부는 연결할 수 없습니다.');
    const from=uniqueMembers(source);
    if(!target)return clone(source);
    const to=uniqueMembers(target);
    if(source.name.trim()!==target.name.trim()||to.size&&![...from.keys()].some(n=>to.has(n)))throw Error('같은 클럽인지 확인하세요.');
    const club={...clone(target),...clone(source)};
    club.id=target.id;
    const batch=typeof require==='function'&&typeof module==='object'&&module.exports?require('./club-skill-batch'):globalThis.window?.KokSkillBatch;
    const keys=new Map();
    for(const m of club.members){
      const old=to.get(m.name.trim());
      if(m.membershipStatus==='withdrawn')m.isClubOfficial=false;
      if(!old)continue;
      const srcKey=batch?.sourceKey?.(m),record=batch?.currentSource(source,m);
      const prior=batch?.currentSource(target,old);
      if(old.memberId)m.memberId=old.memberId;
      if(old.id)m.id=old.id;
      const destKey=batch?.sourceKey?.(m);
      if(record&&srcKey!==destKey)keys.set(srcKey,destKey);
      if(receive){
        // A transferred roster may have locally assigned officers.
        m.isClubOfficial=m.membershipStatus!=='withdrawn'&&old.membershipStatus!=='withdrawn'&&!!old.isClubOfficial;
      }else if((!Number.isFinite(m.skillRating)&&Number.isFinite(old.skillRating)&&!record?.undone)||
          (prior?.appliedAt||0)>(record?.appliedAt||0)){
        delete m.skillRating;
        if(prior&&destKey){
          club.skillReview??={};
          club.skillReview.sources??={};
          club.skillReview.sources[destKey]=clone(prior);
          keys.delete(srcKey);
        }
        for(const k of Object.keys(old))if(k.startsWith('skill'))m[k]=clone(old[k]);
        m.level=rosterSkillLevel(m);
      }
    }
    if(keys.size){
      const src=source.skillReview.sources,out=club.skillReview.sources;
      for(const k of keys.keys())delete out[k];
      for(const [before,after] of keys)out[after]=clone(src[before]);
      for(const e of club.skillReview.latest?.entries||[]){
        if(keys.has(e.sourceKey))e.sourceKey=keys.get(e.sourceKey);
      }
    }
    for(const [name,m] of to){
      if(!from.has(name))club.members.push({...clone(m),membershipStatus:'withdrawn',isClubOfficial:false});
    }
    uniqueMembers(club);
    if(club.members.length>500)throw Error('클럽 명부 인원 한도를 확인하세요.');
    return club;
  }
  const counts=club=>{
    const n=club.members.filter(m=>m.membershipStatus==='withdrawn').length;
    return '활동 '+(club.members.length-n)+'명 · 탈퇴 '+n+'명';
  };
  function sameRoster(a,b){
    const right=uniqueMembers(b);
    return a.members.length===b.members.length&&a.members.every(m=>{
      const n=right.get(m.name.trim());
      return n&&n.grade===m.grade&&n.gender===m.gender&&n.ageGroup===m.ageGroup&&
        n.level===m.level&&(n.skillRating??null)===(m.skillRating??null)&&
        (n.membershipStatus==='withdrawn')===(m.membershipStatus==='withdrawn');
    });
  }
  function incoming(doc,local,b){
    if(!doc||doc.id!==b.id||doc.club?.id!==b.remoteId||!Number.isSafeInteger(doc.revision)||doc.revision<b.revision)throw Error('서버 명부와 연결 정보를 확인하세요.');
    if(plan(local,b)!=='clean')throw Error('기기에서 바뀐 명부를 먼저 확인하세요.');
    if(doc.revision===b.revision)return null;
    return reconcile(doc.club,local,true);
  }
  // Only remember the public game code from a successful publication.
  // Keep restored links and unrelated pages out of a new account's shortcuts.
  function boardTracker(send,previous){
    let last=previous,pending=null;
    return async (account,item)=>{
      const id=item?.gameId;
      if(id!==last){
        last=id;
        pending=id&&account?{...item,account,tries:0}:null;
      }
      if(!pending)return;
      if(pending.account!==account){pending=null;return;}
      const job=pending;
      if(job.running)return;
      job.running=true;
      try{
        await send({action:'boardPin',gameId:id,clubName:job.clubName});
        if(pending===job)pending=null;
      }catch(error){
        if(pending===job&&(++job.tries>=3||['functions/permission-denied','functions/unauthenticated'].includes(error.code)))pending=null;
      }finally{job.running=false;}
    };
  }
  function liveBoard(){
    if(typeof _dailyCheckinId!=='undefined'){
      if(!_dailyCheckinListening||!_dailyCheckinOwnershipVerified||_dailyCheckinNeedsPublish||
         !/^D[A-Z2-9]{7}$/.test(_dailyCheckinId))return;
      return {gameId:_dailyCheckinId,clubName:_dailyOfficialArrivalRoster()?.name||''};
    }
    if(typeof _liveAdminId==='undefined'||!_liveOn||!_liveId||_liveAdminId!==_liveId||
       !/^[A-Z0-9]{6}$/.test(_liveId)||_teamStoredLiveId()!==_liveId)return;
    const clubs=new Map();
    for(const p of currentParticipants){
      const name=p.club||_directPlayers.find(m=>m.name===p.name)?.club;
      if(name)clubs.set(name,(clubs.get(name)||0)+1);
    }
    const top=[...clubs].sort((a,b)=>b[1]-a[1])[0];
    return {gameId:_liveId,clubName:top&&top[1]>currentParticipants.length/2?top[0]:''};
  }
  if(typeof module==='object'&&module.exports){module.exports={plan,same,reconcile,incoming,boardTracker,liveBoard};return;}
  // Keep the account dialog on the free-play page. Other pages also use this module.
  const clubHost=typeof location!=='undefined'&&/\/(?:index\.html)?$/.test(location.pathname||'');
  let loadingClubGames;
  function startClubGames(){
    if(!clubHost||window.openClubGames)return;
    if(!loadingClubGames){
      const script=document.createElement('script');
      const url=new URL('js/club-games.js',location.href);
      url.searchParams.set('v',document.querySelector('meta[name="app-version"]')?.content||'1');
      script.src=url.href;
      loadingClubGames=script;
      script.onerror=()=>{
        loadingClubGames=null;
        if(location.hash==='#club-day'||location.hash==='#club-games'||location.hash?.startsWith('#club-join='))alert('임원 화면을 열지 못했습니다. 인터넷 연결을 확인하고 다시 열어 주세요.');
      };
      script.onload=()=>{if(dialog?.open)render().catch(e=>status(errorText(e)));};
      document.head.append(script);
    }
  }
  let auth,authApi,call,user,busy=false,ready=false,dialog,message='서버 연결 준비 중',lastAttempt=0;
  let finishAuth;
  const firstAuth=new Promise(resolve=>{finishAuth=resolve;});
  startClubGames();
  const read=()=>JSON.parse(localStorage.getItem(KEY)||'{"clubs":[]}');
  const state=()=>JSON.parse(localStorage.getItem(PREFIX+user.uid)||'{}');
  const persist=s=>localStorage.setItem(PREFIX+user.uid,JSON.stringify(s));
  const id=()=>crypto.randomUUID().replace(/-/g,'');
  function status(text){
    message=text;
    document.querySelectorAll('[data-roster-cloud-status]').forEach(e=>{e.textContent=text;});
    document.querySelectorAll('[data-roster-cloud-open]').forEach(e=>{e.disabled=!ready;e.textContent=user?text:'서버 저장 연결';});
  }
  function button(label,action,parent){
    const b=document.createElement('button');b.type='button';b.textContent=label;
    b.onclick=async()=>{b.disabled=true;try{await action();}catch(e){status(errorText(e));alert(errorText(e));}finally{b.disabled=false;}};
    parent.append(b);return b;
  }
  const errorText=e=>e.code==='auth/popup-blocked'?'로그인 창이 차단됐습니다. Safari에서 열고 다시 눌러 주세요.':e.code==='auth/popup-closed-by-user'?'로그인을 취소했습니다.':e.message||'연결하지 못했습니다. 명부는 이 기기에 유지됩니다.';
  function locked(fn){return navigator.locks?navigator.locks.request('minton-roster-cloud',fn):fn();}
  function refreshLocal(){
    if(typeof window.refreshRosterAfterCapture==='function')window.refreshRosterAfterCapture(read());
    else{
      if(typeof window.loadRosters==='function')window.loadRosters();
      if(typeof window.renderClubList==='function')window.renderClubList();
    }
    window.dispatchEvent(new CustomEvent('roster-cloud-restored'));
  }
  function importDoc(doc,expected){
    const data=read();
    if(expected!==undefined&&!same(data,expected))throw Error('기기 명부가 변경됐습니다. 다시 불러와 주세요.');
    const s=state(), club=clone(doc.club), existing=data.clubs.find(c=>c.id===club.id);
    // Keep a full local rollback copy before importing or normalizing any roster.
    localStorage.setItem(BACKUP,JSON.stringify(data));
    if(existing)data.clubs[data.clubs.indexOf(existing)]=club;else data.clubs.push(club);
    data._lvVersion=2;
    localStorage.setItem(KEY,JSON.stringify(data));
    if(!same(read(),data))throw Error('기기 명부 저장을 확인하지 못했습니다.');
    s[club.id]={id:doc.id,revision:doc.revision,base:club,updatedAt:doc.updatedAt};persist(s);
    refreshLocal();status('서버 저장됨');
  }
  // The source publishes local changes. A receiver never queues a server write.
  const nextRead=new Map();
  const readErrors=new Map();
  let setup=typeof location!=='undefined'&&location.hash==='#roster-sync';
  let refreshPending=false;
  const editing=()=>!!document.querySelector?.('.modal-overlay:not(dialog):not(.hidden),dialog[open]:not(.roster-cloud-dialog),.club-name-input:focus');
  function ensure(uid){
    if(!uid||uid!==user?.uid||'currentUser' in auth&&auth.currentUser?.uid!==uid)throw Error('계정이 변경됐습니다. 다시 연결하세요.');
  }
  // The match input snapshot never grants access or changes membership.
  function ratingSource(){
    let initial,finish,epoch=0,pending=null,cache=null,checked=0,failed=false;
    initial=new Promise(resolve=>{finish=resolve;});
    function reset(unavailable=false){
      epoch++;pending=null;cache=null;checked=0;failed=unavailable;
      finish();initial=null;
    }
    function snapshot(){
      if(!cache||cache.uid!==user?.uid||cache.uid!==auth?.currentUser?.uid)return null;
      try{return {...cache,bindings:state()};}catch{return null;}
    }
    function load(){
      if(!user||!auth?.currentUser||user.uid!==auth.currentUser.uid||typeof isTeamSampleMode==='function'&&isTeamSampleMode())return;
      if(pending||Date.now()-checked<30000)return pending;
      const uid=user.uid,version=epoch;
      pending=Promise.resolve().then(()=>{ensure(uid);return call({action:'list'});}).then(result=>{
        if(version!==epoch)return;
        ensure(uid);
        if(!Array.isArray(result?.clubs))throw Error('명부 응답 오류');
        cache={uid,docs:result.clubs};failed=false;checked=Date.now();
        // The roster also has to work offline. This writes only the verified
        // owner's score fields, never the match, a role or a membership list.
        try{rememberScores(uid,result.clubs);}catch{status('기기 명부 저장 대기 · 서버 점수로 편성');}
      }).catch(()=>{
        if(version===epoch){cache=null;failed=true;}
      }).finally(()=>{if(version===epoch)pending=null;});
      return pending;
    }
    function wait(){
      const task=initial?initial.then(load):load();
      if(!task)return;
      const version=epoch;
      return new Promise(resolve=>{
        const timer=setTimeout(()=>{if(version===epoch||pending)failed=true;resolve();},6500);
        task.then(()=>{clearTimeout(timer);resolve();});
      });
    }
    window.KokAutoSkill.connect({ready:wait,snapshot,status:()=>failed?'offline':snapshot()?'connected':'local'});
    return reset;
  }
  const resetRatings=window.KokAutoSkill?ratingSource():()=>{};
  function rememberScores(uid,docs){
    if(!window.KokAutoSkill?.mergeRatings||!window.KokSkillBatch?.sourceKey||typeof editing!=='function'||editing())return;
    ensure(uid);
    const before=read(),bindings=state(),data=clone(before);
    let changed=false;
    for(const [i,c] of data.clubs.entries()){
      if(bindings[c.id]||!c.members?.length)continue;
      const matches=docs.filter(d=>d.owner===uid&&d.club?.name===c.name&&
        (d.club.id===c.id||Array.isArray(d.club.skillRosterAliases)&&d.club.skillRosterAliases.includes(c.id)));
      if(matches.length!==1||Object.values(bindings).some(b=>b.id===matches[0].id))continue;
      const merged=window.KokAutoSkill.mergeRatings(c,matches[0],uid);
      if(merged){data.clubs[i]=merged;changed=true;}
    }
    if(!changed||!same(read(),before)||!same(state(),bindings))return;
    ensure(uid);
    localStorage.setItem('minton_before_skill_merge_v1',JSON.stringify(before));
    localStorage.setItem(KEY,JSON.stringify(data));
    if(same(data,read()))refreshLocal();
  }
  // The host must finish saving the selected club before giving away a
  // creation link. A receiver or unrelated device never becomes a source.
  async function sharedScores(uid,docId,localIds){
    ensure(uid);
    return locked(async()=>{
      ensure(uid);
      const before=read(),bindings=state(),wanted=c=>!localIds||localIds.includes(c.id);
      const docs=docId?[await call({action:'read',id:docId})]:(await call({action:'list'})).clubs;
      const check=()=>{
        ensure(uid);
        if(!same(before,read())||!same(bindings,state()))throw Error('명부가 변경됐습니다. 다시 확인하세요.');
      };
      check();
      for(const doc of docs){
        if(doc.owner!==uid){if(docId)throw Error('명부 소유자를 확인하세요.');continue;}
        const linked=Object.entries(bindings).filter(([,b])=>b.id===doc.id);
        if(linked.length){
          for(const [key,b] of linked){
            const c=before.clubs.find(v=>v.id===key);
            if(!c||!wanted(c)||b.mode==='receive')continue;
            if(b.revision!==doc.revision||plan(c,b)!=='clean')throw Error('공유 명부에 저장할 변경사항이 남아 있습니다.');
          }
          continue;
        }
        const candidates=before.clubs.filter(c=>wanted(c)&&!bindings[c.id]&&c.name===doc.club.name&&
          (c.id===doc.club.id||Array.isArray(doc.club.skillRosterAliases)&&doc.club.skillRosterAliases.includes(c.id)));
        if(candidates.length!==1)continue;
        const club=window.KokAutoSkill?.mergeRatings(candidates[0],doc,uid,true);
        if(!club)continue;
        check();
        const saved=await call({action:'save',id:doc.id,revision:doc.revision,operationId:id(),club});
        check();
        if(saved.id!==doc.id||saved.owner!==uid||saved.revision!==doc.revision+1||
           !same(saved.club.members,club.members))throw Error('명부 점수 저장을 확인해 주세요.');
        Object.assign(doc,saved);
      }
      rememberScores(uid,docs);
      return docs;
    });
  }
  window.prepareSharedScores=async (uid,docId)=>{
    if(!ready)await firstAuth;
    if(!ready||!uid||!docId)throw Error('명부 연결을 확인해 주세요.');
    ensure(uid);
    lastAttempt=0;
    await sync();
    return (await sharedScores(uid,docId))[0];
  };
  // The existing full-roster sync remains authoritative on linked devices.
  // A score-only alias has no right to add, remove or reclassify a member.
  window.saveReviewedScores=async localIds=>{
    if(!localIds?.length)return;
    if(!ready)await firstAuth;
    resetRatings();
    try{
      if(!user||!ready)throw Error('로그인 필요');
      const uid=user.uid;
      lastAttempt=0;
      await sync();
      const docs=await sharedScores(uid,null,localIds);
      const bindings=state(),local=read();
      const verified=localIds.every(key=>{
        const b=bindings[key],c=local.clubs.find(x=>x.id===key);
        if(!c||b?.mode==='receive')return false;
        const doc=docs.find(d=>d.owner===uid&&(b?b.id===d.id:
          d.club.name===c.name&&(d.club.id===key||Array.isArray(d.club.skillRosterAliases)&&d.club.skillRosterAliases.includes(key))));
        if(!doc)return false;
        return c.members.filter(m=>m.membershipStatus!=='withdrawn'&&window.KokSkillBatch.currentSource(c,m))
          .every(m=>{
            const matches=doc.club.members.filter(x=>x.name===m.name&&x.membershipStatus!=='withdrawn');
            return matches.length===1&&(m.skillRating??null)===(matches[0].skillRating??null);
          });
      });
      if(!verified)throw Error('공유 명부 미확인');
      resetRatings();
      status('공유 명부 점수 저장 확인');
    }catch{status('이 기기에 저장됨 · 공유 명부 점수 확인 필요');}
  };
  function storeClub(doc,club,before,mode,uid){
    ensure(uid);
    const data=read(),s=state();
    if(!same(data,before)||editing())throw Error('기기 명부가 변경됐거나 편집 중입니다. 다시 확인하세요.');
    const pos=data.clubs.findIndex(c=>c.id===club.id);
    if(pos>=0&&data.clubs[pos].name.trim()!==doc.club.name.trim())throw Error('같은 번호의 다른 클럽이 있습니다.');
    if(pos<0&&data.clubs.length>=10)throw Error('기기 명부가 가득 찼습니다.');
    if(s[club.id]&&s[club.id].id!==doc.id)throw Error('다른 서버 명부에 연결돼 있습니다.');
    if(Object.entries(s).some(([k,b])=>k!==club.id&&b.id===doc.id&&data.clubs.some(c=>c.id===k)))throw Error('이미 다른 기기 명부에 연결돼 있습니다.');
    localStorage.setItem(BACKUP,JSON.stringify(data));
    if(pos<0)data.clubs.push(club);else data.clubs[pos]=club;
    data._lvVersion=2;
    const binding={id:doc.id,revision:doc.revision,remoteId:doc.club.id,base:club,updatedAt:doc.updatedAt,mode};
    if(mode==='source')binding.remoteBase=doc.club;
    localStorage.setItem(KEY,JSON.stringify(data));
    try{
      if(!same(read(),data))throw Error('기기 저장 확인 실패');
      s[club.id]=binding;persist(s);
    }catch(e){if(same(read(),data))localStorage.setItem(KEY,JSON.stringify(before));throw e;}
    nextRead.set(doc.id,Date.now()+60000);readErrors.delete(doc.id);
    refreshLocal();status(mode==='receive'?'자동 수신 중':'기준 명부 저장됨');
  }
  async function connect(doc,local,mode,uid){
    ensure(uid);
    const receive=mode==='receive';
    if(!receive&&doc.owner!==uid)throw Error('명부 소유자만 기준 기기를 지정할 수 있습니다.');
    const before=read(),initial=state();
    if(local&&!same(before.clubs.find(c=>c.id===local.id),local))throw Error('기기 명부를 다시 확인하세요.');
    const matches=before.clubs.filter(c=>c.name.trim()===doc.club.name.trim()||c.id===doc.club.id);
    if(matches.length!==(local?1:0)||matches.length&&local.id!==matches[0].id)throw Error('연결할 클럽을 다시 확인하세요.');
    const b=local&&initial[local.id];
    if(b&&b.id!==doc.id)throw Error('다른 명부와 이미 연결돼 있습니다.');
    const combined=receive?reconcile(doc.club,local,true):reconcile(local,doc.club,false);
    const note=receive?'서버 명부를 이 기기에 자동으로 받을까요?\n이 기기의 기존 명부는 백업합니다. 기기에서 바꾼 내용은 서버로 보내지 않습니다.':'이 기기를 기준으로 서버 명부를 갱신할까요?\n기존 서버 명부는 이력에 보관합니다.';
    if(!confirm(doc.club.name+' · '+counts(combined)+'\n'+note))return;
    await locked(async()=>{
      ensure(uid);
      const current=await call({action:'read',id:doc.id});ensure(uid);
      if(!same(doc,current)||!same(before,read())||!same(initial,state())||editing())throw Error('명부가 바뀌었습니다. 창을 다시 열어 확인하세요.');
      if(receive){storeClub(current,combined,before,mode,uid);return;}
      const saved=same(combined,current.club)?current:await call({action:'save',id:doc.id,revision:current.revision,club:combined,operationId:id()});
      ensure(uid);
      const normalized=reconcile(saved.club,local,true);
      storeClub(saved,normalized,before,mode,uid);
    });
    finishSetup();
    await render();
  }
  async function receiveOne(uid,key,b){
    const before=read(),local=before.clubs.find(c=>c.id===key);
    if(plan(local,b)!=='clean')return '기기 변경 확인 필요';
    if(editing()||document.hidden)return '자동 수신 대기';
    if((nextRead.get(b.id)||0)>Date.now())return readErrors.get(b.id)||'';
    try{
      const doc=await call({action:'read',id:b.id});ensure(uid);
      if(!same(b,state()[key])||!same(before,read())||editing()||document.hidden)return '자동 수신 대기';
      const club=incoming(doc,local,b);
      readErrors.delete(b.id);
      if(club){
        storeClub(doc,club,before,'receive',uid);
        if(dialog?.open)render().catch(e=>status(errorText(e)));
      }
      nextRead.set(b.id,Date.now()+60000);
      return '';
    }catch(e){
      nextRead.set(b.id,Date.now()+15000);
      readErrors.set(b.id,e.code?'자동 수신 재시도 중':errorText(e));
      return readErrors.get(b.id);
    }
  }
  async function sync(){
    if(!user||busy||setup||Date.now()-lastAttempt<4000)return;
    if(refreshPending&&!editing()){refreshPending=false;refreshLocal();}
    if(!navigator.onLine){status('기기 저장됨 · 서버 연결 대기');return;}
    const uid=user.uid;
    busy=true;lastAttempt=Date.now();
    try{await locked(async()=>{
      ensure(uid);
      let problem='',receiving=false,source=false;
      for(const key of Object.keys(state())){
        ensure(uid);
        const s=state(),b=s[key];if(!b)continue;
        const club=read().clubs.find(c=>c.id===key),p=plan(club,b);
        if(b.mode==='receive'){
          receiving=true;
          const result=await receiveOne(uid,key,b);ensure(uid);
          if(result)problem=result;
          continue;
        }
        if(b.mode==='source')source=true;
        if(['missing','empty','conflict'].includes(p)){problem='명부 변경 확인 필요';continue;}
        if(p==='clean')continue;
        status('서버 저장 중');
        if(!b.pending){
          const outgoing=b.mode==='source'?reconcile(club,b.remoteBase,false):clone(club);
          if(b.mode==='source')b.localPending=clone(club);
          b.pending={action:'save',id:b.id,revision:b.revision,club:outgoing,operationId:id()};persist(s);
        }
        try{
          const sent=clone(b.pending),result=await call(sent);ensure(uid);
          if(!same(b,state()[key])){problem='명부 변경 확인 필요';continue;}
          b.base=sent.club;
          if(b.mode==='source'){
            b.remoteBase=result.club;
            b.base=b.localPending;
            delete b.localPending;
          }
          b.revision=result.revision;b.updatedAt=result.updatedAt;delete b.pending;persist(s);
          if(plan(read().clubs.find(c=>c.id===key),b)!=='clean')problem='기기 변경사항 저장 대기';
        }catch(e){
          if(user?.uid!==uid)return;
          if(e.code==='functions/aborted'){b.conflict=true;persist(s);status('명부 변경 확인 필요');}
          else status('서버 저장 대기 · 다시 연결');
          return;
        }
      }
      const s=state(),unlinked=read().clubs.some(c=>c.members.length&&!s[c.id]);
      status(problem||(receiving?'자동 수신 중':source?'기준 명부 저장됨':unlinked?'서버 연결 안 된 명부 있음':Object.keys(s).length?'서버 저장됨':'서버 저장 연결'));
    });}catch(e){if(user?.uid===uid)status(errorText(e));}finally{busy=false;}
  }

  function finishSetup(){
    if(!setup)return;
    setup=false;
    if(typeof history!=='undefined'&&location.hash==='#roster-sync')history.replaceState(history.state,'',location.pathname+location.search);
  }
  function note(parent,text){
    const p=document.createElement('p');p.textContent=text;parent.append(p);
  }
  function deviceRow(doc,local,s,uid,remote){
    const row=document.createElement('section');dialog.append(row);
    const title=document.createElement('h3');
    title.textContent='서버 · '+doc.club.name+' · '+doc.club.members.length+'명';row.append(title);
    const active=doc.club.members.filter(m=>m.membershipStatus!=='withdrawn'),rated=active.filter(m=>Number.isFinite(m.skillRating)).length;
    note(row,'밸런스게임 '+rated+'명 · 기본 '+(active.length-rated)+'명');
    note(row,counts(doc.club)+' · 버전 '+doc.revision+' · '+new Date(doc.updatedAt).toLocaleString('ko-KR'));
    const matches=local.clubs.filter(c=>c.name.trim()===doc.club.name.trim()||c.id===doc.club.id||s[c.id]?.id===doc.id);
    const c=matches[0],b=c&&s[c.id];
    if(matches.length>1||remote.filter(d=>d.club.name.trim()===doc.club.name.trim()).length>1||
      c&&c.name.trim()!==doc.club.name.trim()||b&&b.id!==doc.id){
      note(row,'같은 이름 또는 식별자가 겹칩니다. 연결할 명부를 먼저 확인하세요.');return;
    }
    if(c){
      try{
        const here=uniqueMembers(c),there=uniqueMembers(doc.club);
        const extra=[...there.keys()].filter(n=>!here.has(n));
        const changed=[...there.keys()].filter(n=>here.has(n)&&there.get(n).grade!==here.get(n).grade);
        note(row,'이 기기 · '+counts(c)+' · 이름 일치 '+(there.size-extra.length)+'명 · 급수 차이 '+changed.length+'명');
        if(extra.length)note(row,'서버에만 있음 · '+extra.join(', '));
        const deviceOnly=[...here.keys()].filter(n=>!there.has(n));
        if(deviceOnly.length)note(row,'기기에만 있음 · '+deviceOnly.join(', '));
        if(here.size&&there.size===extra.length){note(row,'일치하는 회원이 없어 연결을 보류합니다.');return;}
      }catch(e){note(row,errorText(e));return;}
    }
    const clean=b&&plan(c,b)==='clean';
    const current=clean&&b.revision===doc.revision;
    if(b?.mode==='source'){
      const verified=current&&same(b.remoteBase,doc.club)&&sameRoster(c,doc.club);
      note(row,verified?'기준 기기 · 서버와 일치':'기준 기기 · 서버와 변경사항 확인 필요');
      if(verified||b.pending&&!b.conflict){button('지금 확인',checkNow,row);return;}
    }
    if(b?.mode==='receive'){
      note(row,current?'자동 수신 중 · 최신 버전 반영':clean?'새 버전 수신 대기':'기기에서 바뀐 내용이 있어 수신을 멈췄습니다.');
      button('지금 확인',checkNow,row);
      if(!clean)button('백업 후 다시 받기',()=>connect(doc,c,'receive',uid),row);
      return;
    }
    if(b?.mode!=='source')button('자동 수신 시작',()=>connect(doc,c,'receive',uid),row);
    if(setup)return;
    if(c?.members.length&&doc.owner===uid){
      note(row,'기준 기기로 연결하면 이 기기의 변경을 서버로 보냅니다. 서버에만 있는 회원은 탈퇴로 보관합니다.');
      button('이 기기를 기준으로 연결',()=>connect(doc,c,'source',uid),row);
    }
    if(!c)button('불러오기',()=>pull(doc.id),row);
  }
  async function checkNow(){
    finishSetup();nextRead.clear();lastAttempt=0;
    await sync();await render();
  }
  async function render(){
    if(!dialog?.open)return;
    dialog.replaceChildren();
    const header=document.createElement('div');header.className='roster-cloud-heading';dialog.append(header);
    const head=document.createElement('h2');head.id='rosterCloudTitle';head.textContent=setup?'명부 자동 수신':'명부 서버 저장';header.append(head);
    dialog.setAttribute('aria-labelledby',head.id);
    button('닫기',()=>dialog.close(),header);
    if(!setup&&typeof window.openClubGames==='function')button('임원 · 게임 생성',()=>{dialog.close();window.openClubGames();},dialog);
    const info=document.createElement('p');info.textContent=user?user.email:'Google 계정으로 명부를 보관합니다. 재설치 후 같은 계정으로 불러올 수 있습니다.';dialog.append(info);
    const msg=document.createElement('p');msg.setAttribute('role','status');dialog.append(msg);
    if(!user){button('Google로 연결',()=>authApi.signInWithPopup(auth,new authApi.GoogleAuthProvider()),dialog);return;}
    msg.textContent='저장된 명부를 불러오는 중…';
    const uid=user.uid;
    let remote;
    try{
      remote=(await call({action:'list'})).clubs;
    }catch{
      if(!dialog.open||!header.isConnected)return;
      msg.textContent='서버 명부를 불러오지 못했습니다. 연결을 확인해 주세요.';
      button('다시 불러오기',render,dialog);
      button('로그아웃',()=>authApi.signOut(auth),dialog);
      return;
    }
    // A closed or reopened dialog, including after an account switch, owns its own result.
    if(!dialog.open||!header.isConnected)return;
    ensure(uid);
    msg.dataset.rosterCloudStatus='';msg.textContent=message;
    rememberScores(uid,remote);
    const local=read(),s=state();
    const hasRemote=c=>remote.some(d=>d.club.name.trim()===c.name.trim()||d.club.id===c.id);
    if(remote.length)note(dialog,'운영용 기기는 자동 수신을 선택하세요. 앱을 열거나 돌아올 때, 사용 중에는 1분마다 확인합니다.');
    if(!remote.length&&setup)note(dialog,'이 계정에 저장된 명부가 없습니다. 기준 기기의 계정을 확인하세요.');
    for(const doc of remote)deviceRow(doc,local,s,uid,remote);
    if(setup){button('로그아웃',()=>authApi.signOut(auth),dialog);return;}
    const unlinked=local.clubs.filter(c=>!s[c.id]&&c.members.length&&!hasRemote(c));
    if(unlinked.length>1&&!local.clubs.some(c=>!s[c.id]&&hasRemote(c)))button('이 기기 명부 모두 서버에 저장',async()=>{
      await locked(async()=>{
        const latest=state();let conflicts=0;
        for(const club of read().clubs){
          if(latest[club.id]||!club.members.length||!unlinked.some(c=>same(c,club)))continue;
          ensure(uid);
          const doc=await call({action:'create',club});ensure(uid);
          if(!same(doc.club,club)){conflicts++;continue;}
          latest[club.id]={id:doc.id,revision:doc.revision,base:clone(club),updatedAt:doc.updatedAt};persist(latest);
        }
        status(conflicts?'기존 서버 명부 확인 필요':'서버 저장됨');
      });await render();
    },dialog);
    for(const club of local.clubs){
      if(!s[club.id]&&hasRemote(club)||s[club.id]?.mode&&remote.some(d=>d.id===s[club.id].id))continue;
      const row=document.createElement('section');const title=document.createElement('h3');title.textContent=club.name+' · '+club.members.length+'명';row.append(title);dialog.append(row);
      const b=s[club.id];
      if(b?.mode){row.append(Object.assign(document.createElement('p'),{textContent:'연결된 서버 명부를 찾지 못했습니다. 계정과 연결 상태를 확인하세요.'}));continue;}
      if(!b&&!club.members.length){
        const note=document.createElement('p');note.textContent='회원을 추가하면 서버에 저장할 수 있습니다.';row.append(note);continue;
      }
      if(!b){button('서버에 저장',async()=>{
        ensure(uid);
        const doc=await call({action:'create',club});ensure(uid);
        if(!same(doc.club,club)){alert('이 클럽의 서버 명부가 이미 있습니다. 아래 서버 명부에서 불러와 주세요.');await render();return;}
        const latest=state();latest[club.id]={id:doc.id,revision:doc.revision,base:clone(club),updatedAt:doc.updatedAt};persist(latest);status('서버 저장됨');await render();
      },row);continue;}
      const note=document.createElement('p');note.textContent=b.conflict?'다른 기기에서 변경됨':plan(club,b)==='clean'?'서버 저장됨 · '+new Date(b.updatedAt).toLocaleString('ko-KR'):'기기 변경사항 저장 대기';row.append(note);
      if(!b.conflict)button('서버에서 불러오기',()=>pull(b.id),row);
      if(b.conflict){button('서버 명부 불러오기',()=>pull(b.id),row);button('내 명부로 저장',async()=>{
        if(!confirm('서버 명부를 현재 기기 명부로 바꿀까요? 이전 서버 명부는 이력에 보관됩니다.'))return;
        await locked(async()=>{const latest=await call({action:'read',id:b.id});const result=await call({action:'save',id:b.id,revision:latest.revision,club:read().clubs.find(c=>c.id===club.id),operationId:id()});importDoc(result);});await render();
      },row);}
      let historyBox;
      const historyButton=button('저장 이력',async()=>{
        if(historyBox){historyBox.remove();historyBox=null;historyButton.setAttribute('aria-expanded','false');return;}
        const result=await call({action:'history',id:b.id});
        const box=document.createElement('div');row.append(box);historyBox=box;
        historyButton.setAttribute('aria-expanded','true');
        if(!result.versions.length)box.textContent='이전 저장 이력이 없습니다.';
        for(const v of result.versions.slice().reverse())button(new Date(v.updatedAt).toLocaleString('ko-KR')+' · '+v.count+'명 복원',async()=>{
          if(!confirm('이 시점의 명부로 복원할까요? 현재 명부도 이력에 남습니다.'))return;
          await locked(async()=>{const before=read(),current=await call({action:'read',id:b.id});const restored=await call({action:'restore',id:b.id,revision:current.revision,target:v.revision,operationId:id()});importDoc(restored,before);});await render();
        },box);
      },row);historyButton.setAttribute('aria-expanded','false');
    }
    if(local.clubs.some(c=>s[c.id]&&s[c.id].mode!=='receive'&&['save','retry'].includes(plan(c,s[c.id])))){
      button('다시 저장',async()=>{lastAttempt=0;await sync();await render();},dialog);
    }
    button('로그아웃',async()=>{await authApi.signOut(auth);await render();},dialog);
  }
  async function pull(cloudId){
    if(!confirm('서버 명부를 이 기기로 불러올까요? 같은 클럽의 기기 명부는 백업 후 교체합니다.'))return;
    await locked(async()=>{const before=read(),doc=await call({action:'read',id:cloudId});importDoc(doc,before);});await render();
  }
  window.openRosterCloud=async()=>{
    if(!ready){alert('서버 연결을 준비하고 있습니다. 잠시 후 다시 눌러 주세요.');return;}
    if(!dialog){dialog=document.createElement('dialog');dialog.className='roster-cloud-dialog';document.body.append(dialog);dialog.onclose=finishSetup;}
    if(!dialog.open)dialog.showModal();
    try{await render();}catch(e){status(errorText(e));}
  };
  const style=document.createElement('style');style.textContent='.roster-cloud-dialog{box-sizing:border-box;width:min(94vw,560px);max-height:85dvh;margin:auto;padding:20px;border:1px solid #ccdcd5;border-radius:8px;color:#20352c;background:#fff;overflow:auto}.roster-cloud-dialog::backdrop{background:#14231b66}.roster-cloud-heading{display:flex;align-items:center;justify-content:space-between;gap:8px}.roster-cloud-dialog h2{margin:0;font-size:20px}.roster-cloud-dialog h3{font-size:17px}.roster-cloud-dialog p{font-size:14px;overflow-wrap:anywhere}.roster-cloud-dialog section{padding:12px 0;border-top:1px solid #e1e9e5}.roster-cloud-dialog button{min-height:44px;margin:4px;padding:10px 12px;border:1px solid #bfd6ca;border-radius:6px;background:#f1f8f4;color:#23543c;font-size:14px}.roster-cloud-dialog button:disabled{opacity:.5}';document.head.append(style);
  (async()=>{
    try{
      const root='https://www.gstatic.com/firebasejs/10.12.0/';
      const appApi=await import(root+'firebase-app.js');authApi=await import(root+'firebase-auth.js');const f=await import(root+'firebase-functions.js');
      const config=window.KokMatchFirebaseConfig;
      if(!config)throw Error('명부 설정을 읽지 못했습니다.');
      const app=appApi.getApps().find(a=>a.name==='roster-cloud')||appApi.initializeApp(config,'roster-cloud');
      auth=authApi.getAuth(app);const callable=f.httpsCallable(f.getFunctions(app,'us-central1'),'clubRosterCloud');call=async data=>(await callable(data)).data;
      const restored=typeof _teamStoredLiveId==='function'?_teamStoredLiveId():
        typeof DAILY_CHECKIN_KEY!=='undefined'?localStorage.getItem(DAILY_CHECKIN_KEY):null;
      const track=boardTracker(data=>f.httpsCallable(f.getFunctions(app,'us-central1'),'dailyClubGame')(data),restored);
      const trackLive=()=>{
        try{
          const item=liveBoard();
          if(!item)return;
          const uid=user&&auth.currentUser?.uid===user.uid&&Object.values(state()).some(b=>b.mode==='source')?user.uid:null;
          track(uid,item);
        }catch{} // This optional shortcut must never prevent a local save.
      };
      authApi.onAuthStateChanged(auth,u=>{
        user=u;ready=true;finishAuth();resetRatings();nextRead.clear();readErrors.clear();lastAttempt=0;
        status(u?'서버 명부 연결됨':'서버 저장 연결');
        if(setup){
          window.switchNav?.('roster');window.syncBottomNav?.('roster');
          window.openRosterCloud();
          if(u&&Object.values(state()).some(b=>b.mode==='receive'))finishSetup();
        }else if(dialog?.open)render().catch(e=>status(errorText(e)));
        sync();
      });
      setInterval(()=>{if(!document.hidden){sync();trackLive();}},5000);
      document.addEventListener('visibilitychange',trackLive);
      window.addEventListener('pagehide',trackLive);
      window.addEventListener('pagehide',()=>{lastAttempt=0;sync();});
      const resume=()=>{if(!document.hidden){nextRead.clear();lastAttempt=0;sync();}};
      window.addEventListener('online',resume);
      window.addEventListener('pageshow',resume);
      window.addEventListener('storage',e=>{
        if(e.key===KEY)refreshPending=true;
        if(e.key===KEY||user&&e.key===PREFIX+user.uid)sync();
      });
      document.addEventListener('visibilitychange',resume);
      window.addEventListener('hashchange',()=>{
        if(location.hash==='#roster-sync'){setup=true;window.openRosterCloud();}
      });
    }catch(e){finishAuth();resetRatings(true);status('서버 연결 실패 · 새로고침');}
  })();
})();
