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
async function page({user=first,signInAs=first,clubs=[owned],link=true,handler,script=source}={}){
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
  const location={hash:link?'#club-games':'',href:entryUrl,pathname:'/app/index.html',search:''};
  const window={KokMatchFirebaseConfig:{},addEventListener:(k,fn)=>{(events[k]||=[]).push(fn);}};
  const ctx=vm.createContext({
    sdk,location,window,URL,Date:class extends Date{static now(){return now;}},
    history:{replaceState(){location.hash='';}},
    confirm:q=>{confirms.push(q);return !window.reject;},
    document:{body,head,createElement:tag=>new Element(tag),querySelectorAll:()=>[],addEventListener(){}},
    navigator:{onLine:true,clipboard:{writeText:async url=>copies.push(url)},share:async msg=>shares.push(copy(msg))},
    setInterval(){},alert:text=>errors.push(text)
  });
  const load=code=>vm.runInContext(code.replaceAll(/await import\(root\+'firebase-(?:app|auth|functions)\.js'\)/g,'await sdk'),ctx);
  const all=tag=>body.all().filter(n=>n.tag===tag);
  const button=label=>all('button').find(n=>n.textContent===label&&n.parent.isConnected);
  const click=async label=>{const b=button(label);assert(b,label);await b.onclick();await tick();};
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
(async()=>{
  const host=read('roster-cloud').split('  let auth,authApi,call,user,busy=false')[0]+'  let dialog;startClubGames();startClubGames();})();';
  for(const pathname of ['/badminton/index.html','/badminton/','/badminton/team.html','/badminton/skill-review.html']){
    const scripts=[];
    vm.runInNewContext(host,{window:{},location:{pathname,href:'https://example.test'+pathname+'#club-games'},URL,
      document:{createElement:()=>({}),querySelector:()=>({content:'1.2.3'}),head:{append:n=>scripts.push(n.src)}}});
    const free=/\/(?:index\.html)?$/.test(pathname);
    assert.deepEqual(scripts,free?['https://example.test/badminton/js/club-games.js?v=1.2.3']:[]);
  }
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
  console.log('PASS club games UI: entry, account isolation, inline approval, cancellation, navigation, revocation, creation, sharing, retry and owner mutation');
})().catch(e=>{console.error(e);process.exitCode=1;});
