'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {handle}=require('../functions/daily-club-game');
const code=fs.readFileSync(path.join(__dirname,'../js/board-source.js'),'utf8');
const copy=x=>JSON.parse(JSON.stringify(x));
const origin='https://example.test',home=origin+'/app/',team='AB22CD',daily='DXYZ2223',club='C'+'a'.repeat(32),rsvp='TXYZ2223';
const key='a'.repeat(40);
const viewer='가상테스트';
const board={operator:false,clubName:'테스트모임',gameDate:'2026-12-19',board:{round:2,pointSystem:21,gamesPerPlayer:3,active:[],next:[]}};
const accountClub={key,name:'테스트모임',detail:'팀전 · 2026-12-19'};
function page({owner=false,script=code,store=new Map()}={}){
  const p={auth:{currentUser:owner?{uid:'owner'}:null,async authStateReady(){}},
    store,reads:[],prompts:[],viewer,public:[],remote:[],popups:[],rsvp:home+'view.html?id='+team,
    result:()=>({result:copy(board)}),ownerCall:d=>d.action==='boardList'?{clubs:[accountClub]}:copy(board)};
  const apps=[],sdk={
    getApps:()=>apps,initializeApp:(conf,name)=>{const app={name};apps.push(app);return app;},
    getAuth:app=>{assert.equal(app.name,'roster-cloud');return p.auth;},
    getFunctions:(app,region)=>{assert.equal(region,'us-central1');return app;},
    httpsCallable:(app,name)=>async data=>{
      assert.equal(app.name,'roster-cloud');assert.equal(name,'dailyClubGame');
      p.remote.push(copy(data));return {data:await p.ownerCall(data)};
    },
    GoogleAuthProvider:class{setCustomParameters(opt){assert.equal(opt.prompt,'select_account');}},
    signInWithPopup:async auth=>{p.popups.push('signIn');auth.currentUser={uid:'owner'};},
    signOut:async auth=>{p.popups.push('signOut');auth.currentUser=null;}
  };
  const ctx=vm.createContext({mockSdk:sdk,URL,AbortController,setTimeout,clearTimeout,location:new URL(home+'board.html'),
    window:{KokMatchFirebaseConfig:{databaseURL:'https://test.invalid'},prompt:message=>{p.prompts.push(message);return p.viewer;}},
    localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
    fetch:async (url,opt)=>{
      assert.equal(opt.credentials,'omit');assert.equal(opt.redirect,'error');assert.equal(opt.cache,'no-store');
      assert.equal(opt.referrerPolicy,'no-referrer');
      assert(!('Authorization' in (opt.headers||{})));
      if(opt.method==='GET'){p.reads.push(url);return {ok:true,json:async()=>p.rsvp};}
      assert.equal(opt.method,'POST');assert.equal(new URL(url).pathname,'/dailyClubGame');
      const {data}=JSON.parse(opt.body);
      p.public.push(data);const json=await p.result(data);
      return {ok:!json.error,json:async()=>json};
    }});
  vm.runInContext(script.replace(/import\(root\+'firebase-(?:app|auth|functions)\.js'\)/g,'mockSdk'),ctx);
  p.window=ctx.window;p.ctx=ctx;
  p.src=ctx.boardSource;
  return p;
}
async function rejectForeign(script){
  const p=page({script});
  await assert.rejects(p.src.add('https://other.test/app/view.html?id='+team),/회원용/, 'foreign link must fail');
  assert.equal(p.public.length+p.reads.length+p.prompts.length,0);
}
async function integration(){
  const p=page({owner:true});
  const now=Date.parse('2026-12-19T01:00:00Z'),uid='owner',id='a'.repeat(40);
  const crypto=require('node:crypto'),secret=crypto.randomBytes(32).toString('hex');
  process.env.DAILY_CLUB_GAME_ALLOWED=crypto.createHash('sha256').update(id).digest('hex');
  const auth={uid,token:{email_verified:true,email:'owner@example.test',firebase:{sign_in_provider:'google.com'}}};
  const match={t1:[viewer,'예시2'],t2:['예시3','예시4'],court:1,round:1};
  const session={createdAt:now,expiresAt:now+60000,serverSessionId:daily,players:[{id:'one',name:viewer,status:'playing'}],
    event:{active:[match],pointSystem:21,operationStarted:true,courts:1},arrivalClub:'E2E'};
  const data={live:{[team]:{members:{all:[viewer]},createdAt:now,courts:1,pointSystem:21,gamesPerPlayer:3,matches:[match]},
    ['checkin_'+daily]:{session}},rosterAccounts:{[uid]:{[id]:true}},clubRosters:{[id]:{club:{name:'E2E'},owner:uid}},
    dailyClubLinks:{[club]:id},dailyClubRooms:{[id]:{owner:uid,game:{id:club,name:'E2E',date:'2026-12-19',expiresAt:session.expiresAt,
      root:{session:{...session,serverSessionId:club}}}}}};
  const db={ref:path=>({once:async()=>({val:()=>structuredClone(path.split('/').reduce((o,k)=>o?.[k],data)??null)})})};
  p.ownerCall=d=>handle(db,auth,d,secret,now);
  p.result=async d=>({result:await handle(db,null,d,secret,now)});
  const {clubs}=await p.src.list();assert.equal(clubs.length,1);
  const owner=await p.src.view(clubs[0].key);
  assert.equal(owner.board.pointSystem,21);
  for(const code of [team,daily,club]){
    const entry=await p.src.add(code);
    const v=await p.src.view(entry.key);
    assert(!v.operator);assert.equal(v.board.active[0].t1[0],viewer);
    assert.equal(v.board.pointSystem,21);
    if(code===team)assert.equal(v.board.gamesPerPlayer,3);
  }
}
(async()=>{
  await integration();
  await rejectForeign(code);
  const mutant=code.replace('u.origin!==location.origin||','');
  assert.notEqual(mutant,code);await assert.rejects(rejectForeign(mutant),/foreign link must fail/);
  const p=page(),a=p.src;
  assert.deepEqual(copy(await a.list()),{signedIn:false,clubs:[]});
  for(const address of ['','123','day.html#abc','checkin.html?official='+daily+'.secret','checkin.html?id='+daily+'#staff=abc',
    'rsvp.html?id='+rsvp+'&token=x','view.html?id='+team+'&id='+team,'view.html?id='+team+'#desk=test',
    'https://user@example.test/app/view.html?id='+team,home+'view.html?id='+team+'&invite=abc',
    '/unrelated/view.html?id='+team,home+'checkin.html?id='+team,home+'view.html?id='+club,
    'data:text/plain,view.html?id='+team,'checkin.html?id='+daily+'&staffPass=1','rsvp.html?id='+daily]){
    await assert.rejects(a.add(address),/회원용/);
  }
  assert.equal(p.reads.length+p.public.length+p.prompts.length+p.remote.length+p.store.size,0);
  const login=a.signIn();
  assert.deepEqual(p.popups,['signIn'],'popup should be called directly on tap after list');
  await login;
  assert.deepEqual(copy(await a.list()),{signedIn:true,clubs:[accountClub]});
  assert.deepEqual(copy(await a.view(key)),board);
  assert.deepEqual(p.remote,[{action:'boardList'},{action:'boardGet',key}]);
  const c=await a.add(home+'checkin.html?id='+club);
  assert.deepEqual(p.public[0],{action:'view',gameId:club});assert.equal(p.prompts.length,0);
  const d=await a.add(daily.toLowerCase());
  assert.match(p.prompts[0],/이 기기에만/);
  assert.deepEqual(p.public[1],{action:'boardPreview',gameId:daily,viewer});
  const t=await a.add(home+'view.html?id='+team+'&viewer=Other&member=private_id');
  assert.deepEqual(p.public[2],{action:'boardPreview',gameId:team,viewer});
  assert.doesNotMatch(JSON.stringify([...p.store]),/Other|private_id|operator|pointSystem|https:|viewer=/);
  assert.equal(a.watch(t.key,()=>{}),null);
  const feeds=[];
  p.ctx.EventSource=class{
    constructor(url){this.url=url;this.cb={};feeds.push(this);}
    addEventListener(k,fn){this.cb[k]=fn;}
    close(){this.closed=true;}
  };
  for(const k of [key,c.key,'local:ZZZZZZ'])assert.equal(a.watch(k,()=>{}),null);
  assert.equal(feeds.length,0);
  for(const [entry,expected] of [[d,'checkin_'+daily+'/session/serverRevision'],[t,team+'/updatedAt']]){
    let signals=0;
    const stop=a.watch(entry.key,(...args)=>{assert.equal(args.length,0);signals++;});
    const f=feeds.at(-1);assert.equal(f.url,'https://test.invalid/live/'+expected+'.json');
    const send=data=>f.cb.put({data:JSON.stringify({path:'/',data})});
    f.cb.put({data:'broken'});send({members:[]});send('untrusted');assert.equal(signals,0);
    send(5);send(5);send(6);assert.equal(signals,2);send(null);assert.equal(signals,3);
    if(entry===t)stop();else f.cb.cancel();
    assert(f.closed);send(7);assert.equal(signals,3);
  }
  assert.equal((await a.list()).clubs.length,4);
  assert.doesNotMatch(JSON.stringify((await a.list()).clubs),new RegExp(viewer));
  await a.add('rsvp.html?id='+rsvp);
  assert.deepEqual(p.reads,['https://test.invalid/live/rsvp_'+rsvp+'/session/liveUrl.json']);
  assert.equal(p.public.at(-1).gameId,team);assert.equal((await a.list()).clubs.length,4);
  for(const v of [null,'https://other.test/app/view.html?id='+team,'rsvp.html?id='+rsvp,'checkin.html?id='+daily,'view.html?id='+team+'#private']){
    p.rsvp=v;await assert.rejects(a.add(rsvp),/게시|회원용/);
  }
  assert.equal(p.public.length,4);
  const r=page({store:p.store});
  for(const entry of [c,d,t])assert.deepEqual(copy(await r.src.view(entry.key)),board);
  assert.equal(r.prompts.length,0);assert.equal(r.remote.length,0);
  await assert.rejects(a.remove(key));await a.remove(d.key);
  assert.equal((await r.src.list()).clubs.length,2);await assert.rejects(r.src.view(d.key),/회원용/);
  p.viewer=null;await assert.rejects(a.add(daily),/취소/);
  p.viewer=viewer;p.result=()=>({error:{status:'PERMISSION_DENIED'}});
  await assert.rejects(a.add(home+'checkin.html?id='+daily),/본인 이름/);
  assert.equal((await r.src.list()).clubs.length,2);
  p.result=()=>({result:{...board,gameDate:'2027-01-02'}});
  await assert.rejects(a.view(t.key),/만료/);
  for(const extra of [{operator:true},{actor:{id:'1'}},{scope:'secret'},{session:{players:[]}}]){
    p.result=()=>({result:{...board,...extra}});await assert.rejects(a.view(c.key),/회원용/);
  }
  p.ownerCall=async()=>{p.auth.currentUser={uid:'other'};return board;};
  await assert.rejects(a.view(key),/계정/);
  await a.signOut();assert(!p.auth.currentUser);await assert.rejects(a.view(key),/계정/);
  const latch=Promise.withResolvers();
  r.result=()=>latch.promise;
  const pending=r.src.view(c.key);await r.src.remove(c.key);
  latch.resolve({result:board});await assert.rejects(pending,/계정|다시|삭제/);
  await a.remove(t.key);assert.equal(p.store.size,0);
  const embedded=page(),field={},form={},cancel={};
  const dialog={querySelector:q=>({input:field,form,'#cancelBoardViewer':cancel}[q]),
    showModal(){this.open=true;},close(){this.open=false;this.onclose();}};
  embedded.window.document={getElementById:id=>id==='boardIdentity'?dialog:null};
  const launch=embedded.src.add(rsvp);
  await new Promise(r=>setImmediate(r));
  assert(dialog.open);assert.equal(embedded.prompts.length+embedded.public.length,0);
  field.value=' '+viewer+' ';form.onsubmit({preventDefault(){}});
  await launch;
  assert.equal(field.value,'');
  assert.deepEqual(embedded.public,[{action:'boardPreview',gameId:team,viewer}]);
  const second=embedded.src.add(team);
  cancel.onclick();
  await assert.rejects(second,/취소/);assert.equal(embedded.public.length,1);
  console.log('PASS board source local D/C/team, RSVP URL, viewer consent, credentials, roles, account switch, revocation and removal');
})().catch(e=>{console.error(e);process.exitCode=1;});
