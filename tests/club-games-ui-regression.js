'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const read=name=>fs.readFileSync(path.join(__dirname,'..','js',name+'.js'),'utf8');
const source=read('club-games');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const copy=obj=>JSON.parse(JSON.stringify(obj));
const today='2027-01-09';
const now=Date.parse('2027-01-08T16:30:00Z');
const first={uid:'test-a',email:'a@example.test',displayName:'T01'};
const second={uid:'test-b',email:'b@example.test',displayName:'T02'};
const owned={clubId:'a',name:'E2E-A',owner:true,count:21,revision:4,officers:[]};
const granted={clubId:'b',name:'E2E-B',owner:false,count:5,revision:1};
const gameId='C'+'b'.repeat(32);
const gameUrl='https://example.test/app/checkin.html?id='+gameId;
const entryUrl='https://example.test/app/index.html#club-games';
class Element{
  constructor(tag){
    this.tag=tag;this.children=[];this.attrs={};this.dataset={};this.value='';this.textContent='';
  }
  append(...nodes){for(const child of nodes){child.parent=this;this.children.push(child);}}
  replaceChildren(){this.children.forEach(c=>c.parent=null);this.children=[];}
  get isConnected(){return this.root===true||!!this.parent?.isConnected;}
  setAttribute(k,v){this.attrs[k]=v;}
  getAttribute(k){return this.attrs[k]??null;}
  showModal(){this.open=true;}
  close(){this.open=false;this.onclose?.();}
  all(){return [this,...this.children.flatMap(c=>c.all())];}
  reportValidity(){return true;}
}
async function page({user=first,signInAs=first,clubs=[owned],link=true,handler,script=source,href=entryUrl}={}){
  const calls=[],events={},copies=[],shares=[],confirms=[],firebase=[],errors=[];
  const body=new Element('body'),head=new Element('head');
  body.root=head.root=true;
  const auth={currentUser:user},watchers=[];
  const change=who=>{auth.currentUser=who;for(const fn of watchers)fn(who);};
  const sdk={
    getApps:()=>firebase,initializeApp:(_,name)=>{const app={name};firebase.push(app);return app;},
    getAuth:()=>auth,getFunctions:(_,region)=>({region}),
    GoogleAuthProvider:class{setCustomParameters(){}},
    signInWithPopup:async()=>change(signInAs),signOut:async()=>change(null),
    onAuthStateChanged:(_,cb)=>{watchers.push(cb);cb(auth.currentUser);},
    httpsCallable:(app,name)=>async req=>{
      calls.push({region:app.region,name,request:copy(req)});
      if(name==='clubRosterCloud')return {data:{clubs:[]}};
      const result=handler?await handler(req):{clubs};
      return {data:copy(result)};
    }
  };
  const location=new URL(href);
  if(!link)location.hash='';
  const window={KokMatchFirebaseConfig:{},addEventListener:(k,fn)=>{(events[k]||=[]).push(fn);}};
  const ctx=vm.createContext({
    sdk,location,window,URL,crypto:require("node:crypto").webcrypto,Date:class extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}},
    history:{replaceState(_state,_title,url){location.href=new URL(url,location.href).href;}},
    confirm:q=>{confirms.push(q);return !window.reject;},
    document:{body,head,createElement:tag=>new Element(tag),querySelectorAll:()=>[],addEventListener(){}},
    navigator:{onLine:true,clipboard:{writeText:async url=>copies.push(url)},share:async msg=>shares.push(copy(msg))},
    setInterval(){},alert:text=>errors.push(text)
  });
  const load=code=>vm.runInContext(code.replaceAll(/await import\(root\+'firebase-(?:app|auth|functions)\.js'\)/g,'await sdk'),ctx);
  const all=tag=>body.all().filter(n=>n.tag===tag);
  const button=label=>all('button').find(n=>n.textContent===label&&n.parent.isConnected);
  const click=async label=>{const b=button(label);assert(b,label);if(b.onclick)await b.onclick();else {assert.equal(b.type,'submit');await b.parent.onsubmit({preventDefault(){}});}await tick();};
  const text=()=>body.all().map(n=>n.textContent).filter(Boolean).join('|');
  load(script);
  await tick();
  return {body,window,all,button,click,calls,copies,shares,confirms,change,location,text,errors,firebase,
    emit:name=>(events[name]||[]).forEach(fn=>fn()),
    async roster(){
      ctx.localStorage={getItem:()=>null};
      load(read('roster-cloud'));await tick();await window.openRosterCloud();
    }};
}
async function officerOnly(script){
  // Ignore extra fields even if a list response contains an unrelated officer.
  const officer={...granted,officers:[{name:'E2E-X',email:'x@example.test'}]};
  const p=await page({clubs:[officer],script});
  assert.match(p.text(),/E2E-B/);
  assert(!p.button('임원 승인')&&!p.button('권한 회수'),'officer must not see owner controls');
  assert.doesNotMatch(p.text(),/E2E-X|x@example|서버 명부 5명/);
  assert.equal(p.all('input').length,0);
}
const clubId='a'.repeat(40),inviteId='e'.repeat(32),requestId='d'.repeat(32);
const joinUrl='https://example.test/app/index.html#club-join='+clubId+'.'+inviteId;
const invite={inviteId,expiresAt:now+86400000};
const applicant={requestId,name:'T23',email:second.email};
const pendingClub={...owned,clubId,invite,pending:[applicant]};
const actions=p=>p.calls.map(c=>c.request.action);
async function hiddenInvitation(script){
  const p=await page({script,clubs:[{...pendingClub,owner:false}]});
  for(const label of ['임원 초대 링크 만들기','초대 링크 복사','초대 링크 공유','초대 종료','승인','거절']){
    assert(!p.button(label),'only the owner may manage invitations');
  }
  assert.doesNotMatch(p.text(),/T23|b@example/);
}
async function invitations(){
  await hiddenInvitation(source);
  const exposed=source.replace('if(club.owner)manage(', 'if(true)manage(');
  assert.notEqual(exposed,source);
  await assert.rejects(hiddenInvitation(exposed),/only the owner may manage invitations/);

  // Owner and applicant use separate sessions. Only the server sees both.
  const club={...owned,clubId,pending:[]};
  let state='ready';
  const owner=await page({handler:req=>{
    if(req.action==='list')return {clubs:[club]};
    if(req.action==='invite'){club.invite=invite;return invite;}
    if(req.action==='closeInvite')delete club.invite;
    if(req.action==='approve'||req.action==='reject'){
      state=req.action==='approve'?'approved':'ready';
      club.pending=[];
    }
    return {ok:true};
  }});
  const manual=owner.all('details').find(n=>n.all().some(x=>x.tag==='input'));
  assert(manual&&!manual.open,'manual grant remains collapsed');
  await owner.click('임원 초대 링크 만들기');
  assert.deepEqual(owner.calls[1].request,{action:'invite',clubId});
  assert.equal(owner.copies.length+owner.shares.length,0,'do not share automatically');
  await owner.click('초대 링크 복사');
  await owner.click('초대 링크 공유');
  assert.deepEqual(owner.copies,[joinUrl]);
  assert.equal(owner.shares[0].url,joinUrl);
  assert.doesNotMatch(JSON.stringify(owner.shares),/a@example|b@example|T23/);
  const guest=await page({user:null,signInAs:second,href:owner.copies[0],handler:req=>{
    if(req.action==='joinInfo')return {name:club.name,state,expiresAt:invite.expiresAt};
    if(req.action==='join'){
      state='pending';club.pending=[applicant];
      return {ok:true,state};
    }
    if(req.action==='list')return {clubs:[granted,{...granted,name:club.name,clubId}]};
  }});
  assert.deepEqual(actions(guest),[]);
  await guest.click('Google로 로그인');
  assert.deepEqual(guest.calls.map(c=>c.request),[{action:'joinInfo',clubId,inviteId}]);
  assert.match(guest.text(),/E2E-A/);
  const fields=guest.all('input');
  assert.equal(fields.length,1,'applicant supplies name only');
  assert.equal(fields[0].value,second.displayName);
  fields[0].value='T23';
  await guest.click('임원 신청');
  assert.deepEqual(guest.calls[1].request,{action:'join',clubId,inviteId,name:'T23'});
  assert(!guest.button('오늘 게임 생성'));
  assert(!guest.button('임원 신청'));
  await guest.click('승인 상태 확인');
  assert.equal(actions(guest).at(-1),'joinInfo');
  assert.equal(actions(guest).filter(a=>a==='join').length,1);
  assert(!guest.button('오늘 게임 생성'));
  await owner.click('목록 새로고침');
  assert.match(owner.text(),/T23/);assert.match(owner.text(),/b@example/);

  async function review(label,confirmLabel,payload){
    const before=owner.calls.length;
    await owner.click(label);
    const stale=owner.button(confirmLabel);
    assert(stale,confirmLabel);
    if(payload.requestId){
      assert.match(owner.text(),/T23/);assert.match(owner.text(),/b@example/);
    }
    await owner.click('취소');
    await stale.onclick();
    assert.equal(owner.calls.length,before,'cancel invalidates the confirmation');
    await owner.click(label);
    await owner.click(confirmLabel);
    assert.deepEqual(owner.calls[before].request,payload);
  }
  await review('승인','승인 확정',{action:'approve',requestId,clubId});
  await guest.click('승인 상태 확인');
  assert.equal(guest.location.href,entryUrl,'remove invitation from address when approved');
  assert.deepEqual(actions(guest).slice(-2),['joinInfo','list']);
  assert.equal(guest.all('select')[0].value,clubId,'open the approved club');
  assert(guest.button('오늘 게임 생성'));
  assert(!guest.button('임원 초대 링크 만들기'));

  club.pending=[{...applicant,requestId:'f'.repeat(32)}];
  await owner.click('목록 새로고침');
  await review('거절','거절 확정',{action:'reject',requestId:club.pending[0].requestId,clubId});
  await review('초대 종료','종료 확정',{action:'closeInvite',clubId,inviteId});
  assert(!owner.button('초대 링크 복사'));
  assert.equal(owner.confirms.length,0);
  const switched=await page({clubs:[pendingClub]});
  await switched.click('승인');
  const stale=switched.button('승인 확정');
  switched.change(second);await tick();
  await stale.onclick();
  assert(!actions(switched).includes('approve'),'account switch invalidates pending approval');
  const changedUser=await page({href:joinUrl,handler:()=>({name:'E2E-A',state:'ready',expiresAt:invite.expiresAt})});
  const old=changedUser.button('임원 신청');
  assert(old,'invitation offers a join action to the current account');
  changedUser.change(second);await tick();
  if(old.onclick)await old.onclick();else await old.parent.onsubmit({preventDefault(){}});
  assert(!actions(changedUser).includes('join'),'stale invitation must not be submitted by another user');
  let finish;
  const delayed=await page({href:joinUrl,handler:req=>req.action==='joinInfo'
    ?new Promise(resolve=>{finish=resolve;}):{clubs:[]}});
  delayed.change(null);await tick();
  finish({name:'E2E-STALE',state:'approved',expiresAt:invite.expiresAt});await tick();
  assert.deepEqual(actions(delayed),['joinInfo'],'signed-out response may not open game list');
  assert.doesNotMatch(delayed.text(),/E2E-STALE/);
  assert(delayed.button('Google로 로그인'));

}
(async()=>{
  const host=read('roster-cloud').split('  let auth,authApi,call,user,busy=false')[0]+'  let dialog;startClubGames();startClubGames();})();';
  for(const pathname of ['/badminton/index.html','/badminton/','/badminton/team.html','/badminton/skill-review.html']){
    const scripts=[];
    vm.runInNewContext(host,{window:{},location:{pathname,href:'https://example.test'+pathname+'#club-games'},URL,
      document:{createElement:()=>({}),querySelector:()=>({content:'1.2.3'}),head:{append:n=>scripts.push(n.src)}}});
    const free=/\/(?:index\.html)?$/.test(pathname);
    assert.deepEqual(scripts,free?['https://example.test/badminton/js/club-games.js?v=1.2.3']:[]);
  }
  const dayUrl='https://example.test/app/index.html#club-day';
  const deniedDay=await page({href:dayUrl,clubs:[granted]});
  assert.deepEqual(actions(deniedDay),['list']);
  assert(!deniedDay.button('위임 링크 만들기'));
  const member={name:'가상임원',key:'2'.repeat(64),official:true};
  const issuedPass={passId:'f'.repeat(32),token:'d'.repeat(64),date:today,name:member.name};
  let passes=[],checked=0;
  const dayOwner=await page({href:dayUrl,handler:req=>{
    if(req.action==='list')return {clubs:[granted,{...owned,clubId}]};
    assert.equal(req.clubId,clubId);
    if(req.action==='dayList')return {today,members:[member],passes};
    if(req.action==='dayIssue'){
      assert.equal(checked,1);
      assert.equal(req.date,today);assert.equal(req.memberKey,member.key);
      assert.match(req.issueId,/^[a-f0-9]{32}$/);
      passes=[issuedPass];return issuedPass;
    }
    assert.equal(req.action,'dayRevoke');
    assert.equal(req.passId,issuedPass.passId);
    passes=[];return {ok:true};
  }});
  dayOwner.window.prepareSharedScores=async(uid,id)=>{assert.equal(uid,first.uid);assert.equal(id,clubId);checked++;};
  assert(dayOwner.button('위임 링크 만들기').disabled);
  assert(!dayOwner.button('임원 승인')&&!dayOwner.button('오늘 게임 생성'));
  const who=dayOwner.all('select')[0];who.value=member.key;who.onchange();
  assert(!dayOwner.button('위임 링크 만들기').disabled);
  await dayOwner.click('위임 링크 만들기');
  assert.deepEqual(actions(dayOwner),['list','dayList','dayIssue','dayList']);
  assert.equal(dayOwner.shares.length+dayOwner.copies.length,0);
  await dayOwner.click('링크 복사');await dayOwner.click('개인톡으로 공유');
  const privateUrl='https://example.test/app/day.html#'+clubId+'.'+issuedPass.passId+'.'+issuedPass.token;
  assert.equal(dayOwner.copies[0],privateUrl);
  assert.equal(dayOwner.shares[0].url,privateUrl);
  assert(!JSON.stringify(dayOwner.shares).includes(member.name));
  const expiredShare=dayOwner.button('링크 복사');
  await dayOwner.click('위임 목록');
  assert(dayOwner.button('위임 링크 만들기').disabled);
  dayOwner.window.reject=true;
  await dayOwner.click('위임 회수');assert.equal(passes.length,1);
  dayOwner.window.reject=false;
  await dayOwner.click('위임 회수');assert.equal(passes.length,0);
  assert.equal(checked,1,'revoking a pass must never require a roster write');
  const blocked=await page({href:dayUrl,handler:req=>req.action==='list'?{clubs:[{...owned,clubId}]}:{today,members:[member],passes:[]}});
  blocked.window.prepareSharedScores=async()=>{throw Error('conflict');};
  const sel=blocked.all('select')[0];sel.value=member.key;sel.onchange();
  await blocked.click('위임 링크 만들기');
  assert(!actions(blocked).includes('dayIssue'));
  assert.match(blocked.text(),/공유 명부 저장 상태/);
  await expiredShare.onclick();
  assert.equal(dayOwner.copies.length,1);
  assert(!dayOwner.button('링크 복사'));
  assert(!actions(dayOwner).some(a=>['join','approve','grant','invite'].includes(a)));

  const entry=await page({link:false});
  assert.equal(entry.calls.length,0,'no game request on normal app startup');
  await entry.roster();
  assert(entry.button('임원 · 게임 생성'));
  await entry.click('임원 · 게임 생성');
  assert.equal(entry.all('dialog').filter(n=>n.open).length,1);
  assert.equal(entry.firebase.length,1);assert.equal(entry.firebase[0].name,'roster-cloud');
  assert.equal(entry.calls.at(-1).name,'dailyClubGame');
  assert.equal(entry.calls.at(-1).region,'us-central1');
  assert.deepEqual(entry.calls.at(-1).request,{action:'list'});
  assert.deepEqual(entry.errors,[]);

  const login=await page({user:null,clubs:[]});
  assert.equal(login.calls.length,0);
  await login.click('Google로 로그인');
  assert.match(login.text(),/연결된 클럽이 없습니다/);
  assert(!login.button('오늘 게임 생성'));
  await login.click('로그아웃');
  assert(login.button('Google로 로그인'));
  assert.doesNotMatch(login.text(),/a@example/);
  await login.click('닫기');assert.equal(login.location.hash,'');

  await officerOnly(source);
  const mutant=source.replace('if(club.owner)manage(', 'if(true)manage(');
  assert.notEqual(mutant,source);
  await assert.rejects(officerOnly(mutant),/officer must not see owner controls/);
  const unguarded=source.replace("review(id,clubs,club,o,{action:'revoke'","submit(id,clubs,club,{action:'revoke'");
  assert.notEqual(unguarded,source);
  const broken=await page({script:unguarded,clubs:[{...owned,officers:[{officerId:'x',name:'T05',email:'t05@example.test'}]}]});
  await broken.click('권한 회수');
  assert(broken.calls.some(c=>c.request.action==='revoke'),'mutation bypasses review');
  const owner=copy(owned);
  const m=await page({handler:req=>{
    if(req.action==='grant'){owner.officers=[{officerId:'x1',email:req.email,name:req.name}];return {ok:true};}
    if(req.action==='revoke'){owner.officers=[];return {ok:true};}
    return {clubs:[owner,granted]};
  }});
  const inputs=m.all('input');
  inputs[0].value='  T03 ';inputs[1].value=' T03@EXAMPLE.test ';
  const submit=()=>m.all('form')[0].onsubmit({preventDefault(){}});
  submit();
  assert.match(m.text(),/임원 승인 확인.*E2E-A.*T03.*t03@example.test/);
  const stale=m.button('승인 확정');
  assert.equal(m.calls.length,1);
  await m.click('취소');await stale.onclick();
  assert.equal(m.calls.length,1,'cancelled grant must not be sent');
  assert.deepEqual(m.all('input').map(n=>n.value),['T03','t03@example.test']);
  submit();await m.click('승인 확정');
  assert.deepEqual(m.calls[1].request,{action:'grant',clubId:'a',email:'t03@example.test',name:'T03'});
  assert.equal(m.calls[2].request.action,'list');assert.match(m.text(),/t03@example.test/);
  assert.equal(m.copies.length,0);assert.equal(m.shares.length,0);
  await m.click('임원 링크 복사');assert.deepEqual(m.copies,[entryUrl]);
  // Newly approved officer opens the shared entry in a separate, empty browser.
  // No roster module or local club storage is available on the second device.
  let issued=false;
  const guest=await page({user:null,signInAs:{uid:'third',email:owner.officers[0].email,displayName:'T03'},handler:req=>{
    if(req.action==='list')return {clubs:owner.officers.length?
      [{clubId:owner.clubId,name:owner.name,owner:false,...(issued?{gameId,gameDate:today}:{})}]:[]};
    assert.deepEqual(copy(req),{action:'create',clubId:owner.clubId,courts:4});
    issued=true;
    return {created:true,gameId,gameDate:today};
  }});
  assert.equal(guest.location.href,m.copies[0]);
  assert.equal(guest.calls.length,0);
  await guest.click('Google로 로그인');
  assert.match(guest.text(),/T03/);assert.match(guest.text(),/E2E-A · 임원/);
  assert(!guest.button('임원 승인'));assert.equal(guest.all('input').length,0);
  assert.doesNotMatch(guest.text(),/서버 명부 21명|a@example/);
  await guest.click('오늘 게임 생성');
  assert.equal(guest.all('a')[0].href,gameUrl);
  await guest.click('목록 새로고침');
  assert.equal(guest.all('a')[0].href,gameUrl);assert(!guest.button('오늘 게임 생성'));
  assert.deepEqual(guest.calls.map(x=>x.request.action),['list','create','list']);
  assert(guest.calls.every(x=>x.name==='dailyClubGame'));
  await m.click('권한 회수');
  assert.match(m.text(),/임원 권한 회수 확인.*E2E-A.*T03.*t03@example.test/);
  await m.click('취소');
  assert.equal(m.calls.length,3,'cancelled revocation must not be sent');
  assert.equal(owner.officers.length,1);
  await m.click('권한 회수');
  const revoke=m.button('회수 확정');
  await Promise.all([revoke.onclick(),revoke.onclick()]);
  assert.equal(m.confirms.length,0,'officer actions use no native prompts');
  await guest.click('목록 새로고침');
  assert.match(guest.text(),/연결된 클럽이 없습니다/);
  assert.equal(guest.all('a').length,0);assert(!guest.button('오늘 게임 생성'));
  assert.deepEqual(m.calls[3].request,{action:'revoke',clubId:'a',officerId:'x1'});
  assert.equal(m.calls[4].request.action,'list');assert.doesNotMatch(m.text(),/t03@example.test/);
  const clubSelect=m.all('select')[0];
  clubSelect.value='b';clubSelect.onchange();
  assert.match(m.text(),/E2E-B · 임원/);
  assert(!m.button('임원 승인'));

  for(const event of ['hashchange','pagehide','account']){
    const review=await page({clubs:[{...owned,officers:[{name:'T04',email:'t04@example.test',officerId:'x4'}]}]});
    await review.click('권한 회수');
    const oldConfirm=review.button('회수 확정');
    if(event==='account')review.change(second);
    else {review.location.hash='';review.emit(event);}
    await tick();
    assert(!review.button('회수 확정'));
    await oldConfirm.onclick();
    assert(!review.calls.some(c=>c.request.action==='revoke'),event+' must cancel review');
  }

  let release;
  const p=await page({handler:req=>req.action==='create'?new Promise(resolve=>{release=resolve;}):{clubs:[granted]}});
  const selector=p.all('select')[0];
  assert.equal(selector.children.length,12);
  selector.value='5';
  const create=p.button('오늘 게임 생성');
  const running=create.onclick();
  assert.equal(p.confirms.length,1,'game creation keeps original prompt');
  await create.onclick();
  await p.window.openClubGames();
  assert.equal(p.calls.length,2,'no duplicate request from a double tap');
  assert.deepEqual(p.calls[1].request,{action:'create',clubId:'b',courts:5});
  release({created:true,gameId,gameDate:today});
  await running;
  assert.equal(p.all('a')[0].href,gameUrl);
  assert(!p.button('오늘 게임 생성'),'today in KST uses existing game');
  assert.equal(p.copies.length+p.shares.length,0,'sharing must be user initiated');
  await p.click('게임 링크 복사');await p.click('게임 링크 공유');
  assert.deepEqual(p.copies,[gameUrl]);assert.equal(p.shares[0].url,gameUrl);
  assert(!p.button('임원 링크 복사'));
  const old=await page({clubs:[{...granted,gameId,gameDate:'2027-01-08'}]});
  assert.equal(old.all('a')[0].href,gameUrl);assert(old.button('오늘 게임 생성'));

  let failed=true;
  const retry=await page({handler:()=>{
    if(failed)throw Error('failure');
    return {clubs:[granted]};
  }});
  failed=false;await retry.click('목록 다시 확인');assert(retry.button('오늘 게임 생성'));
  const switched=await page({handler:req=>{
    if(req.action==='create')return new Promise(resolve=>{release=resolve;});
    return {clubs:[granted]};
  }});
  const pending=switched.button('오늘 게임 생성').onclick();
  switched.change(second);await tick();
  release({created:true,gameId,gameDate:today});await pending;
  assert.equal(switched.all('a').length,0,'ignore a response from the previous account');
  assert.match(switched.text(),/b@example/);
  assert.doesNotMatch(switched.text(),/a@example/);
  const bad=await page({clubs:[{...granted,gameId:'invalid',gameDate:today}]});
  assert.equal(bad.all('a').length,0);
  await invitations();
  console.log('PASS club games UI: owner-only invitation, join, approval, rejection, closure, entry, account isolation, inline approval, cancellation, navigation, revocation, creation, sharing, retry and owner mutation');
})().catch(e=>{console.error(e);process.exitCode=1;});
